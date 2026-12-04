"""Run a whole task set with one command (T2 plan Task 13 slimmed-down MVP, Task 14b):

    PYTHONPATH=eval eval/.venv/bin/python -m forgepilot_eval run --config <yaml> --taskset <json> --out eval/runs/<name> [--repeats N] [--resume] [--yes] [--env-file <.env>]

For each instance, "run -> grade"; infra_error and rate_limited are retried per D10 (rate_limited backs off first),
deterministic infra errors are not retried, and grading-phase infra_error only re-grades.
Writes summary.json / summary.md; however it ends, it first saves the proxy log (proxy.jsonl), scans the output
directory with check-secrets, then cleans up by label.
Exit codes: 0 = evaluation complete and scan clean; 1 = invalid, scan found issues, or cancelled; 2 = pre-run checks failed.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import signal
import subprocess
import sys
import time
from dataclasses import asdict
from pathlib import Path

from .config import config_hash, load_config
from .grade import grade
from .repo_prep import BaseMismatch, DirtyWorktree, HistoryLeak
from .report import aggregate, estimate_cost, outcome, render_md
from .run_task import ProviderAccessError, TaskRecord, proxy_routes, run_instance
from .sandbox import DockerError, cleanup_run, start_proxy
from .taskset import local_platform, taskset_sha256

REPO = Path(__file__).resolve().parents[2]
RATE_LIMIT_BACKOFF_S = 60
DETERMINISTIC = (BaseMismatch, HistoryLeak, DirtyWorktree)  # deterministic properties of the image; retrying is wasted work (author, 2026-11-26)


def load_rows(ts: dict) -> dict[str, dict]:
    """Task sets record only instance_id; dataset rows are fetched using the dataset and revision pinned in the task set."""
    from datasets import load_dataset

    want = set(ts["instance_ids"])
    rows = {r["instance_id"]: dict(r) for r in load_dataset(ts["dataset"], split="test", revision=ts["revision"])
            if r["instance_id"] in want}
    missing = want - set(rows)
    if missing:
        raise ValueError(f"{ts['dataset']}@{ts['revision']} has no rows for {sorted(missing)}")
    return rows


def read_env_key(path: Path, name: str) -> str | None:
    for line in path.read_text(encoding="utf-8").splitlines():
        k, sep, v = line.partition("=")
        if sep and k.strip().removeprefix("export ").strip() == name:
            return v.strip().strip("'\"")
    return None


def require_proxy(proxy) -> None:
    """If the proxy is down, every later run would fail fast: abort without writing this task's done.json, leaving it
    for resume (author, 2026-11-27)."""
    if not proxy.running():
        raise DockerError(f"model proxy container {proxy.name} is not running; aborted. Fix it and continue with --resume")


def run_one(inst: dict, cfg, run: str, out: Path, proxy) -> list[TaskRecord]:
    """All attempts for one instance (the last one is the final result); before each attempt, check the proxy is still
    running. run_instance reports infra_error in two ways: returning a record with infra_error, or raising after writing
    record.json -- both are handled; only exceptions raised before run_instance writes the record propagate directly.
    Grading-phase infra_error only re-grades the same patch without re-running the agent (author, 2026-11-26)."""
    recs: list[TaskRecord] = []
    for attempt in range(1, cfg.scoring["max_retries"] + 2):
        if recs and outcome(recs[-1]) == "rate_limited":
            time.sleep(RATE_LIMIT_BACKOFF_S)
        require_proxy(proxy)
        d = out / inst["instance_id"] / str(attempt)
        deterministic = False
        try:
            rec = run_instance(inst, cfg, run, out, attempt)
        except Exception as e:
            if isinstance(e, ProviderAccessError) or not (d / "record.json").exists():  # 401/403: no retry, abort the whole evaluation
                raise
            rec = TaskRecord(**json.loads((d / "record.json").read_text(encoding="utf-8")))
            deterministic = isinstance(e, DETERMINISTIC)
        if rec.failure_type == "none":
            patch = (d / "patch.diff").read_bytes().decode("utf-8", errors="surrogateescape")
            for n in range(1, cfg.scoring["max_retries"] + 2):
                g = grade(inst, patch, d / "grade" / str(n), run, cfg.grade_timeout_s)
                print(f"  {inst['instance_id']} #{attempt} grade {n}: {g.status}", flush=True)
                if g.status != "infra_error":
                    break
            rec.grade_status, rec.grade_image, rec.grade_image_digest, rec.grade_arch = g.status, g.image, g.image_digest, g.arch
            (d / "record.json").write_text(json.dumps(asdict(rec), indent=2, ensure_ascii=False), encoding="utf-8")
        recs.append(rec)
        print(f"  {inst['instance_id']} #{attempt}: {outcome(rec)}" + (f" ({rec.failure_reason})" if rec.failure_reason else ""),
              flush=True)
        if deterministic or rec.failure_type == "none" or outcome(rec) not in cfg.scoring["retry_then_exclude"]:
            break
    return recs


def check_secrets(out: Path, name: str, value: str) -> bool:
    """Never raises (called in finally, so it must not mask the original exception or block cleanup); failing to run
    counts as not clean."""
    try:
        r = subprocess.run(["node", "--experimental-strip-types", str(REPO / "scripts" / "check-secrets.ts"),
                            "--env", name, "--local-paths", str(out)], cwd=REPO, env={**os.environ, name: value})
    except OSError as e:
        print(f"check-secrets failed to run: {e}", file=sys.stderr)
        return False
    return r.returncode == 0


def run_eval(a: argparse.Namespace) -> int:
    out = Path(a.out)
    if out.exists() and not a.resume:
        print(f"output directory already exists, refusing to run: {out} (add --resume to continue)", file=sys.stderr)
        return 2
    if a.repeats < 1:
        print("--repeats must be at least 1", file=sys.stderr)
        return 2
    cfg = load_config(a.config)
    if not all((cfg.bundle / f).is_file() for f in ("bin/fp-entry", "VERSION")):
        print(f"bundle has no bin/fp-entry or VERSION: {cfg.bundle}; run scripts/build-eval-bundle.sh {local_platform()} first",
              file=sys.stderr)
        return 2
    ts = json.loads(Path(a.taskset).read_text(encoding="utf-8"))
    plat = local_platform()
    no_image = [i for i in ts["instance_ids"] if plat not in ts["images"][i]]
    if no_image:
        print(f"task set {ts['name']} has no {plat} images: {no_image}", file=sys.stderr)
        return 2
    key_env = cfg.model["keyEnv"]
    key = read_env_key(Path(a.env_file), key_env)
    if not key:
        print(f"{key_env} not found in {a.env_file}", file=sys.stderr)
        return 2

    sha = taskset_sha256(a.taskset)
    meta = {"config_hash": config_hash(cfg), "taskset_sha256": sha,
            "VERSION": (cfg.bundle / "VERSION").read_text(encoding="utf-8").strip(), "repeats": a.repeats}
    if out.exists():  # reached only with --resume
        old = json.loads((out / "run.json").read_text(encoding="utf-8")) if (out / "run.json").is_file() else {}
        diff = [k for k in meta if old.get(k) != meta[k]]
        if diff:
            print(f"run.json does not match this run, refusing to resume: {', '.join(diff)}", file=sys.stderr)
            return 2

    n = len(ts["instance_ids"])
    todo = sum(not (out / f"rep-{k}" / i / "done.json").exists()
               for k in range(1, a.repeats + 1) for i in ts["instance_ids"])
    assumed = cfg.assumed_tokens_per_run
    est = estimate_cost(cfg, todo)
    print(f"Estimated cost: {est:.2f} yuan ({todo} run(s) ({n} tasks x {a.repeats} repeats, excluding completed) x {assumed['input']} input + "
          f"{assumed['output']} output tokens each, retries extra; assumption source: {assumed['source']})")
    if not a.yes and input("Continue? [y/N] ").strip().lower() != "y":
        print("Cancelled")
        return 1

    rows = load_rows(ts)
    run = out.name
    if out.exists():  # reached only by a resume that passed the run.json check: a previously killed run may have left a proxy container with the same name, so clean up by run name
        cleanup_run(run)
    out.mkdir(parents=True, exist_ok=True)
    (out / "run.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    error: BaseException | None = None
    proxy = None
    try:
        proxy = start_proxy(run, proxy_routes(cfg), {key_env: key})
        reps, attempts = [], []
        for k in range(1, a.repeats + 1):
            rep, finals = out / f"rep-{k}", []
            for iid in ts["instance_ids"]:
                d = rep / iid
                if (d / "done.json").exists():
                    recs = [TaskRecord(**x) for x in json.loads((d / "done.json").read_text(encoding="utf-8"))]
                else:
                    if d.resolve().parent != rep.resolve():  # only <out>/rep-<k>/<instance_id>/ may be deleted
                        raise ValueError(f"instance directory is not under {rep}: {d}")
                    if d.exists():
                        shutil.rmtree(d)
                    inst = {**rows[iid], "image": ts["images"][iid][plat], "probe_blobs": ts["probe_blobs"][iid],
                            "taskset_sha256": sha}
                    recs = run_one(inst, cfg, run, rep, proxy)
                    require_proxy(proxy)  # if the proxy died during the last attempt the result is untrustworthy, so don't write done.json
                    d.mkdir(parents=True, exist_ok=True)
                    (d / "done.json").write_text(json.dumps([asdict(r) for r in recs], indent=2, ensure_ascii=False),
                                                 encoding="utf-8")
                attempts += recs
                finals.append(recs[-1])
            reps.append(finals)
        s = {"taskset": {"name": ts["name"], "version": ts["version"], "sha256": sha},
             "config_hash": meta["config_hash"], "model": cfg.model["id"], "platform": plat,
             "estimate": {"yuan": est, "source": assumed["source"]},
             **aggregate(reps, cfg, ts["name"], attempts)}
        (out / "summary.json").write_text(json.dumps(s, indent=2, ensure_ascii=False), encoding="utf-8")
        (out / "summary.md").write_text(render_md(s), encoding="utf-8")
    except BaseException as e:
        error = e
        raise
    finally:
        # Wrap-up order: save proxy log -> scan (including on abnormal end) -> clean up; the first two steps never raise
        if proxy is not None:
            try:  # each line has only route, field names, sampling params and status code; used by T2-14 to verify temperature/top_p (author, 2026-11-26); appended on resume
                with (out / "proxy.jsonl").open("a", encoding="utf-8") as f:
                    f.write("".join(json.dumps(x) + "\n" for x in proxy.logs()))
            except Exception as pe:
                print(f"failed to save proxy log: {type(pe).__name__}: {pe}", file=sys.stderr)
        clean = check_secrets(out, key_env, key)
        try:
            cleanup_run(run)
        except Exception as ce:
            if error is None:
                print("evaluation finished, cleanup failed", file=sys.stderr)
                raise
            print(f"cleanup_run also failed (original exception is re-raised): {type(ce).__name__}: {ce}", file=sys.stderr)

    rate = "—" if s["success_rate"] is None else f"{s['success_rate']:.1%}"
    print(f"status {s['status']}; success rate {rate}; actual cost {s['cost']['actual_yuan']:.4f} yuan; summary: {out / 'summary.md'}")
    return 0 if s["status"] == "complete" and clean else 1


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="forgepilot_eval")
    sub = p.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run", help="run a whole task set and summarize")
    r.add_argument("--config", required=True)
    r.add_argument("--taskset", required=True)
    r.add_argument("--out", required=True)
    r.add_argument("--repeats", type=int, default=1, help="how many times to run each task (each repeat is written to <out>/rep-<k>/)")
    r.add_argument("--resume", action="store_true", help="resume an existing --out: check run.json and skip tasks that have done.json")
    r.add_argument("--yes", action="store_true", help="skip the cost confirmation")
    r.add_argument("--env-file", default=str(REPO / ".env"), help="the API key is read only from here (default: .env at the repo root)")
    return run_eval(p.parse_args(argv))


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))  # make SIGTERM also go through the finally cleanup
    sys.exit(main())
