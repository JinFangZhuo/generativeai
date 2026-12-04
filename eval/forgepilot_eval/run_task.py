"""Single-task run (T2 plan Task 12, slimmed-down MVP): one repetition of one instance = new container -> truncate
history -> agent runs via the proxy -> extract patch -> remove container.

No grading: failure_type none means pending grading; grade fields are filled in by T2-13 after calling grade
(author, 2026-11-26). The model proxy is started first by the caller from proxy_routes(cfg) (one per evaluation).
"""

from __future__ import annotations

import json
import re
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path

from .config import EvalConfig, config_hash
from .engine_client import run_task
from .policy import Policy, PolicyConfig
from .repo_prep import extract_patch, resolve_effective_base, truncate_history
from .sandbox import PROXY_ALIAS, PROXY_PORT, Sandbox

REPO_DIR = "/testbed"
RATE_LIMIT = re.compile(r"\b429\b|rate.?limit", re.I)  # a standalone 429; does not match numbers like 264292
# Model service errors (upstream 5xx, proxy 502, proxy unreachable): pi 1.5.1 errorMessage starts with "5xx: " or
# "5xx ", or with the openai SDK's "Connection error." (author set this to infra_error 2026-11-27; examples in
# test_classify_run_failed_by_last_error)
MODEL_SERVICE_ERROR = re.compile(r"(?:5\d\d\b|Connection error\.)")
ACCESS_DENIED = re.compile(r"40[13]\b")  # same format "<status>: <body>", only the start is checked (author, 2026-11-28)
USAGE_KEYS = ("input", "output", "cacheRead", "cacheWrite", "reasoning")


class ProviderAccessError(RuntimeError):
    """The model service rejected with 401/403 (auth failure, quota exhausted, no permission): an account or config
    problem; abort the whole evaluation without assigning any result."""


@dataclass
class TaskRecord:
    instance_id: str
    config_hash: str
    taskset_sha256: str
    failure_type: str = "infra_error"  # none (pending grading) / empty_patch / run_failed / rate_limited / timeout / tool_budget / infra_error
    failure_reason: str | None = None
    usage: dict = field(default_factory=lambda: dict.fromkeys(USAGE_KEYS, 0))  # accumulated; reasoning is a subset of output
    usage_complete: bool = True  # False when some request has null (unknown) usage
    requests: int = 0  # number of model.request.finished events
    tool_calls: int = 0
    wall_s: float = 0.0  # wall clock of the agent run (run_task)
    snapshot: dict | None = None  # taken from run.started
    grade_status: str | None = None
    grade_image: str | None = None
    grade_image_digest: str | None = None
    grade_arch: str | None = None


def add_request(rec: TaskRecord, ev: dict) -> None:
    """Accumulate usage from one model.request.finished. Errored requests (e.g. 429) have null usage per the contract
    and are not billed, so they don't count as unknown usage; any other request (including aborted ones, which upstream
    may have partially billed) without usage sets usage_complete=False (author, 2026-11-26)."""
    rec.requests += 1
    if ev.get("usage") is None:
        if ev.get("stopReason") != "error":
            rec.usage_complete = False
    else:
        for k in USAGE_KEYS:
            rec.usage[k] += ev["usage"].get(k, 0)


def proxy_routes(cfg: EvalConfig) -> dict:
    """Routes for start_proxy: sampling params are written into every request by the proxy via params (pi 1.5.1 does not send top_p)."""
    m = cfg.model
    return {m["route"]: {"base": m["base"], "keyEnv": m["keyEnv"], "model": m["id"], "params": dict(cfg.sampling)}}


def models_json(cfg: EvalConfig) -> dict:
    """The pi models.json read by the runner in the container: access goes through the proxy, and apiKey is a literal
    placeholder (the key lives only in the proxy)."""
    m = cfg.model
    return {"providers": {m["provider"]: {
        "baseUrl": f"http://{PROXY_ALIAS}:{PROXY_PORT}/{m['route']}", "api": "openai-completions", "apiKey": "unused",
        "compat": m["compat"], "models": [{"id": m["id"], **m["pi"]}],
    }}}


def run_instance(inst: dict, cfg: EvalConfig, run: str, out_dir: Path, attempt: int) -> TaskRecord:
    """inst must contain instance_id, base_commit, problem_statement, image (name@digest chosen for this host's
    platform), probe_blobs (the task set's value) and taskset_sha256. Writes events.jsonl, patch.diff and record.json
    under out_dir/<instance_id>/<attempt>/. The container mounts only fp-out/ inside it (models.json is written before
    the container starts; the runner writes raw.jsonl and sessions/); the host's own files stay outside the mount, so
    symlinks the container places in the mount cannot reach them. On any exception, record.json (infra_error plus
    reason) is written first, then the exception is re-raised."""
    iid = inst["instance_id"]
    d = Path(out_dir) / iid / str(attempt)
    d.mkdir(parents=True)  # never overwrite an existing run
    mount = d / "fp-out"
    mount.mkdir()
    rec = TaskRecord(iid, config_hash(cfg), inst["taskset_sha256"])
    policy = Policy(PolicyConfig(cfg.tools, cfg.danger_patterns, cfg.max_tool_calls))
    last_error: list[str | None] = [None]  # errorMessage of the last request
    patch = ""

    def on_event(ev: dict) -> None:
        events.write(json.dumps(ev, ensure_ascii=False) + "\n")
        if ev["type"] == "run.started":
            rec.snapshot = ev.get("snapshot")
        elif ev["type"] == "model.request.finished":
            add_request(rec, ev)
            last_error[0] = ev.get("errorMessage")

    with open(d / "events.jsonl", "w", encoding="utf-8") as events:
        try:
            (mount / "models.json").write_text(json.dumps(models_json(cfg)), encoding="utf-8")
            prompt = cfg.prompt_file.read_text(encoding="utf-8").replace("{problem_statement}", inst["problem_statement"])
            start = {"type": "start_task", "requestId": "py-start", "sessionId": f"{iid}-{attempt}", "prompt": prompt,
                     "model": {"provider": cfg.model["provider"], "id": cfg.model["id"]},
                     "contextFiles": [], "interceptMode": "callback"}
            with Sandbox(run, inst["image"], cfg.bundle, mount) as sb:
                eff = resolve_effective_base(sb, REPO_DIR, inst["base_commit"])
                truncate_history(sb, REPO_DIR, eff, inst["probe_blobs"])
                cmd = sb.entry_cmd(["--models", "/fp-out/models.json", "--workdir", REPO_DIR,
                                    "--sessions-root", "/fp-out/sessions", "--record-pi-events", "/fp-out/raw.jsonl",
                                    "--tools", ",".join(cfg.tools), "--thinking", cfg.thinking])
                t0 = time.monotonic()
                res = run_task(cmd, start, policy.decide, on_event, cfg.task_timeout_s, kill=sb.kill,
                               should_cancel=lambda: policy.exhausted)
                rec.wall_s = round(time.monotonic() - t0, 3)
                rec.failure_type, rec.failure_reason = _classify(res, policy, last_error[0])
                if rec.failure_type != "infra_error":  # keep partial patches from failed runs for diagnosis
                    try:
                        patch = extract_patch(sb, REPO_DIR, eff)
                    except Exception as e:
                        if rec.failure_type == "none":  # a run pending grading without a patch is an infra error
                            raise
                        rec.failure_reason = f"{rec.failure_reason}; patch not extracted: {type(e).__name__}: {e}"
                    if rec.failure_type == "none" and not patch.strip():
                        rec.failure_type, rec.failure_reason = "empty_patch", "agent made no changes"
        except BaseException as e:
            rec.failure_type, rec.failure_reason = "infra_error", f"{type(e).__name__}: {e}"
            raise
        finally:
            rec.tool_calls = policy.calls
            (d / "patch.diff").write_bytes(patch.encode("utf-8", errors="surrogateescape"))
            (d / "record.json").write_text(json.dumps(asdict(rec), indent=2, ensure_ascii=False), encoding="utf-8")
    return rec


def _classify(res, policy: Policy, last_error: str | None) -> tuple[str, str | None]:
    if res.timed_out:
        return "timeout", "task wall clock limit reached"
    if policy.exhausted:
        return "tool_budget", f"tool call limit reached ({policy.cfg.max_tool_calls})"
    if res.failure:  # bridge or runner exited abnormally, protocol error
        return "infra_error", res.failure
    t = res.terminal
    if t["type"] == "run.failed":
        if last_error and ACCESS_DENIED.match(last_error):
            raise ProviderAccessError(f"model service denied access (account or config problem); the whole evaluation was aborted. Fix it and continue with --resume: {last_error}")
        if last_error and RATE_LIMIT.search(last_error):
            return "rate_limited", t.get("reason")
        if last_error and MODEL_SERVICE_ERROR.match(last_error):
            return "infra_error", t.get("reason")
        return "run_failed", t.get("reason")
    if t["type"] == "run.cancelled":
        return "run_failed", "run cancelled without a cancel request"
    return "none", None
