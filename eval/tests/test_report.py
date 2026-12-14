"""T2-13: summary, cost, and the single command (plan Task 13, slimmed-down MVP).

Summary and cost are pure functions; the command's unit cases fake run_instance, grade, the proxy, and cleanup, and only check-secrets runs for real;
the last docker case runs smoke-v1 end to end with a fake model (no real model calls).
"""

import dataclasses
import json
import time
import uuid
from dataclasses import asdict
from pathlib import Path

import pytest

from conftest import ARCH, REPO, XFAIL_T24_13
from forgepilot_eval import __main__ as cli
from forgepilot_eval import sandbox
from forgepilot_eval.config import load_config
from forgepilot_eval.grade import GradeResult
from forgepilot_eval.repo_prep import BaseMismatch
from forgepilot_eval.report import actual_cost, aggregate, bootstrap_ci95, estimate_cost, render_md
from forgepilot_eval.run_task import ProviderAccessError, TaskRecord
from forgepilot_eval.sandbox import DockerError
from test_run_task import fake_js, sh  # noqa: F401 — fake_js is a fixture

CONFIG = REPO / "eval" / "configs" / "qwen3.6.yaml"
KIMI = REPO / "eval" / "configs" / "kimi-k2.6.yaml"
KEY = "sk-fake-t13-0123456789"


def rec(iid="i", ft="none", grade=None, arch="amd64", usage=None, **kw) -> TaskRecord:
    r = TaskRecord(iid, "h", "s", failure_type=ft, grade_status=grade, grade_arch=arch if grade else None, **kw)
    if usage:
        r.usage.update(usage)
    return r


# ---------- cost ----------

def test_estimate_cost():
    cfg = load_config(CONFIG)  # 1.8 / 10.8 yuan per million; 400k input + 13k output per run
    assert estimate_cost(cfg, 2) == pytest.approx(2 * (0.4 * 1.8 + 0.013 * 10.8))


def test_actual_cost_counts_cache_at_input_price_and_reasoning_once():
    cfg = load_config(CONFIG)
    a = rec(usage={"input": 1_000_000, "cacheRead": 500_000, "cacheWrite": 500_000, "output": 100, "reasoning": 80})
    assert actual_cost([a], cfg) == pytest.approx((2_000_000 * 1.8 + 100 * 10.8) / 1e6)
    assert actual_cost([rec(usage={"output": 100, "reasoning": 80})], cfg) == pytest.approx(100 * 10.8 / 1e6)


# ---------- summary (D10) ----------

def test_d10_failures_in_denominator_and_excluded_listed():
    cfg = load_config(CONFIG)
    finals = [rec("a", grade="resolved"), rec("b", grade="patch_apply_failed"), rec("c", ft="empty_patch"),
              rec("d", ft="infra_error", failure_reason="HistoryLeak: x")]
    s = aggregate([finals], cfg, "smoke", finals)
    assert s["measured"] == 3 and s["resolved"] == 1
    assert "d (repeat 1): infra_error" in render_md({**s, "taskset": {"name": "smoke", "version": 1, "sha256": "x"},
                                               "model": "m", "config_hash": "h", "platform": "p",
                                               "estimate": {"yuan": 0, "source": "s"}})
    assert s["success_rate"] == pytest.approx(1 / 3)
    assert s["excluded"] == [{"instance_id": "d", "repeat": 1, "failure_type": "infra_error", "failure_reason": "HistoryLeak: x"}]
    assert s["failure_types"] == {"resolved": 1, "patch_apply_failed": 1, "empty_patch": 1, "infra_error": 1}
    assert s["status"] == "invalid"  # 1/4 exceeds 5%


@pytest.mark.parametrize("n_ok, status", [(20, "complete"), (19, "complete"), (18, "invalid")])
def test_d10_five_percent_threshold(n_ok, status):
    """Invalid only when the excluded fraction "exceeds" 5%: 1/21 and 1/20 are valid, 1/19 is invalid. A grade of infra_error is excluded too."""
    cfg = load_config(CONFIG)
    finals = [rec(str(i), grade="resolved") for i in range(n_ok)] + [rec("x", grade="infra_error", arch="")]
    assert aggregate([finals], cfg, "smoke", finals)["status"] == status


def test_non_smoke_taskset_requires_amd64_grading():
    cfg = load_config(CONFIG)
    many = [rec(str(i), grade="resolved") for i in range(20)]
    arm = [rec("arm", grade="unresolved", arch="arm64")]
    assert aggregate([many + arm], cfg, "smoke", many + arm)["status"] == "complete"  # smoke sets are unaffected
    s = aggregate([many + arm], cfg, "dev", many + arm)
    assert s["status"] == "invalid" and any("arm64" in r for r in s["invalid_reasons"])
    # records with grading infra_error and empty grade_arch are already excluded per D10 and skip the architecture check
    infra = [rec("x", grade="infra_error", arch="")]
    assert aggregate([many + infra], cfg, "dev", many + infra)["status"] == "complete"


def test_per_run_stats_token_caliber_and_cost():
    cfg = load_config(CONFIG)
    a = rec("a", grade="resolved", usage={"input": 10, "cacheRead": 5, "cacheWrite": 7, "output": 3, "reasoning": 2},
            requests=4, wall_s=10.0)
    b = rec("b", grade="unresolved", usage={"input": 30, "output": 2}, requests=2, wall_s=20.0, usage_complete=False)
    retried = rec("b", ft="infra_error", usage={"input": 1_000_000})  # the retried attempt also cost money
    s = aggregate([[a, b]], cfg, "smoke", [a, retried, b])
    assert s["per_run"]["tokens"] == {"mean": 25, "median": 25}  # input+cacheRead+output: 18 and 32
    assert s["per_run"]["requests"] == {"mean": 3, "median": 3}
    assert s["per_run"]["wall_s"] == {"mean": 15, "median": 15}
    assert s["cost"]["actual_yuan"] == pytest.approx(actual_cost([a, retried, b], cfg))
    assert s["cost"]["runs"] == 3 and s["cost"]["usage_unknown_runs"] == 1


# ---------- repeats and per-task bootstrap (T2-14b) ----------

def test_repeat_mean_and_sample_stdev():
    cfg = load_config(CONFIG)
    ids = "abcd"
    rep1 = [rec(i, grade="resolved" if i in "ab" else "unresolved") for i in ids]  # 0.5
    rep2 = [rec(i, grade="resolved" if i == "a" else "unresolved") for i in ids]  # 0.25
    s = aggregate([rep1, rep2], cfg, "smoke", rep1 + rep2)
    assert s["repeats"] == {"success_rates": [0.5, 0.25], "mean": pytest.approx(0.375), "stdev": pytest.approx(0.1768, abs=1e-4)}
    assert s["runs"] == 8 and s["success_rate"] == pytest.approx(3 / 8)
    one = aggregate([rep1], cfg, "smoke", rep1)["repeats"]
    assert one == {"success_rates": [0.5], "mean": 0.5, "stdev": None}


def test_bootstrap_all_resolved_and_seed_fixed():
    cfg = load_config(CONFIG)
    reps = [[rec(i, grade="resolved") for i in "abc"]] * 2
    assert aggregate(reps, cfg, "smoke", reps[0] * 2)["bootstrap_ci95"] == [1.0, 1.0]
    mixed = [[rec(i, grade="resolved" if i in "ab" else "unresolved") for i in "abcdefgh"],
             [rec(i, grade="resolved" if i in "ac" else "unresolved") for i in "abcdefgh"]]
    lo, hi = bootstrap_ci95(mixed, cfg)
    assert 0 <= lo < 0.25 < hi <= 1  # point estimate 0.25 is inside the interval, which is not degenerate
    assert bootstrap_ci95(mixed, cfg) == [lo, hi]  # fixed seed, reproducible result


def test_bootstrap_skips_task_never_measurable():
    """A task with infra_error in both repeats is left out of the bootstrap (not counted as 0)."""
    cfg = load_config(CONFIG)
    reps = [[rec("a", grade="resolved"), rec("b", ft="infra_error")] for _ in range(2)]
    s = aggregate(reps, cfg, "smoke", reps[0] + reps[1])
    assert s["bootstrap_ci95"] == [1.0, 1.0] and s["excluded_fraction"] == 0.5
    assert [(e["instance_id"], e["repeat"]) for e in s["excluded"]] == [("b", 1), ("b", 2)]  # the excluded list identifies the repeat
    assert aggregate([[rec("b", ft="infra_error")]], cfg, "smoke", [])["bootstrap_ci95"] is None


def test_kimi_config_loads_with_explicit_sampling():
    assert set(load_config(KIMI).raw["sampling"]) == {"temperature", "top_p"}  # D7: written explicitly


# ---------- command (fake run_instance / grade / proxy) ----------

@pytest.fixture
def env(tmp_path, monkeypatch):
    """Returns go(scripts, grades=None, args=...) -> (exit code, output dir, calls). scripts[iid] lists the result of each attempt."""
    bundle = tmp_path / "bundle"
    (bundle / "bin").mkdir(parents=True)
    (bundle / "bin" / "fp-entry").write_text("")
    (bundle / "VERSION").write_text("abc123 pi@1.5.1 node@24.15.0\n")
    monkeypatch.setattr(cli, "load_config", lambda p: dataclasses.replace(load_config(p), bundle=bundle))
    envf = tmp_path / ".env"
    envf.write_text(f"OTHER=1\nDASHSCOPE_API_KEY={KEY}\n")
    calls = {"run": [], "grade": [], "proxy": [], "cleanup": [], "sleep": [], "seq": [], "checks": 0, "alive": []}  # seq: order of proxy start and cleanup
    class FakeProxy:
        name = "fp-proxy-fake"

        def running(self):  # checked once before each task; always running once alive is used up
            calls["checks"] += 1
            return calls["alive"].pop(0) if calls["alive"] else True

        def logs(self):
            return [{"route": "qwen", "fields": ["model"], "sampling": {"temperature": 1.0, "top_p": 0.95}, "status": 200}]

    def start_proxy(run, routes, e):
        calls["proxy"].append((run, routes, e))
        calls["seq"].append(("proxy", run))
        return FakeProxy()

    def cleanup_run(run):
        calls["cleanup"].append(run)
        calls["seq"].append(("cleanup", run))

    monkeypatch.setattr(cli, "start_proxy", start_proxy)
    monkeypatch.setattr(cli, "cleanup_run", cleanup_run)
    monkeypatch.setattr(cli.time, "sleep", calls["sleep"].append)
    monkeypatch.setattr(cli, "load_rows", lambda ts: {i: {"instance_id": i, "row": True} for i in ts["instance_ids"]})

    def go(scripts, grades=None, args=(), out_name="t13-run", alive=()):
        calls["alive"][:] = alive
        ids = list(scripts)
        ts = tmp_path / "ts.json"
        ts.write_text(json.dumps({"name": "smoke", "version": 1, "dataset": "d", "revision": "r", "instance_ids": ids,
                                  "images": {i: {"linux-arm64": f"{i}-arm", "linux-x64": f"{i}-x64"} for i in ids},
                                  "probe_blobs": {i: [f"blob-{i}"] for i in ids}}))
        grades = {i: list(g) for i, g in (grades or {}).items()}

        def run_instance(inst, cfg, run, out, attempt):
            iid = inst["instance_id"]
            calls["run"].append((iid, attempt, inst["image"], inst["probe_blobs"], inst["row"], out))
            kind = scripts[iid][attempt - 1]
            if kind == "bug":  # fails before record.json is written
                raise ValueError("boom")
            d = out / iid / str(attempt)
            d.mkdir(parents=True)
            r = TaskRecord(iid, "h", inst["taskset_sha256"], failure_type="none" if kind == "leak" else kind,
                           usage={"input": 100, "output": 10, "cacheRead": 0, "cacheWrite": 0, "reasoning": 0}, requests=2)
            err = {"raise": DockerError("docker run failed"), "mismatch": BaseMismatch("base_commit is not HEAD"),
                   "denied": ProviderAccessError("403: quota exhausted; fix it and continue with --resume")}.get(kind)
            if err:  # like the real run_instance: write the infra_error record first, then raise
                r.failure_type, r.failure_reason = "infra_error", f"{type(err).__name__}: {err}"
            (d / "patch.diff").write_text("diff --git a/x b/x\n" if kind == "none" else "")
            (d / "events.jsonl").write_text(f'{{"leak": "{KEY}"}}\n' if kind == "leak" else "{}\n")
            (d / "record.json").write_text(json.dumps(asdict(r)))
            if err:
                raise err
            return r

        def grade(inst, patch, out_dir, run, timeout_s):
            calls["grade"].append((inst["instance_id"], patch, out_dir, run, timeout_s, inst["image"]))
            status = grades.get(inst["instance_id"], []).pop(0) if grades.get(inst["instance_id"]) else "resolved"
            return GradeResult(status, inst["image"], "sha256:x" if status != "infra_error" else "", "arm64" if status != "infra_error" else "")

        monkeypatch.setattr(cli, "run_instance", run_instance)
        monkeypatch.setattr(cli, "grade", grade)
        out = tmp_path / "runs" / out_name
        code = cli.main(["run", "--config", str(CONFIG), "--taskset", str(ts), "--out", str(out),
                         "--env-file", str(envf), *(["--yes"] if "--no-yes" not in args else []),
                         *[a for a in args if a != "--no-yes"]])
        return code, out, calls

    go.calls = calls
    return go


def summary(out: Path) -> dict:
    return json.loads((out / "summary.json").read_text())


def test_clean_run_grades_and_writes_summary(env):
    code, out, calls = env({"a__a-1": ["none"], "b__b-2": ["empty_patch"]})
    assert code == 0
    assert [c[:2] for c in calls["run"]] == [("a__a-1", 1), ("b__b-2", 1)]
    # the image comes from the task set's images for the local architecture, probe_blobs from the task set, and the dataset row is merged into inst
    assert calls["run"][0][2] == {"linux-arm64": "a__a-1-arm", "linux-x64": "a__a-1-x64"}[ARCH]
    assert calls["run"][0][3] == ["blob-a__a-1"] and calls["run"][0][4] is True
    # only runs pending grading (failure_type=none) are graded; the patch comes from patch.diff; the grading timeout comes from the config
    assert [(g[0], g[1], g[2], g[4]) for g in calls["grade"]] == [
        ("a__a-1", "diff --git a/x b/x\n", out / "rep-1" / "a__a-1" / "1" / "grade" / "1", 1800)]
    # the proxy log is saved verbatim before cleanup (T2-14 checks the sampling parameters)
    proxy = [json.loads(l) for l in (out / "proxy.jsonl").read_text().splitlines()]
    assert proxy == [{"route": "qwen", "fields": ["model"], "sampling": {"temperature": 1.0, "top_p": 0.95}, "status": 200}]
    rec_a = json.loads((out / "rep-1" / "a__a-1" / "1" / "record.json").read_text())
    assert (rec_a["grade_status"], rec_a["grade_image_digest"], rec_a["grade_arch"]) == ("resolved", "sha256:x", "arm64")
    s = summary(out)
    assert s["status"] == "complete" and s["success_rate"] == 0.5
    assert s["failure_types"] == {"resolved": 1, "empty_patch": 1}
    assert s["taskset"]["name"] == "smoke" and len(s["config_hash"]) == 64
    assert "Success rate" in (out / "summary.md").read_text()
    # the proxy gets only the key variable; the eval name is the output directory name; cleanup always happens
    assert calls["proxy"][0][0] == "t13-run" and calls["proxy"][0][2] == {"DASHSCOPE_API_KEY": KEY}
    assert calls["cleanup"] == ["t13-run"]
    assert KEY not in (out / "summary.json").read_text() + (out / "summary.md").read_text()


def test_infra_error_retries(env):
    """Run phase: both ways of surfacing infra_error (return value; raise after writing the record) are retried, up to 3 times, then excluded if still failing.
    Grading phase: infra_error only re-grades the same patch (up to 2 more times), without rerunning the agent (author 2026-11-26)."""
    code, out, calls = env({"a__a-1": ["infra_error", "raise", "none"], "b__b-2": ["raise"] * 3, "c__c-3": ["none"]},
                           grades={"a__a-1": ["infra_error", "resolved"], "c__c-3": ["infra_error"] * 3})
    assert [c[:2] for c in calls["run"]] == [("a__a-1", 1), ("a__a-1", 2), ("a__a-1", 3),
                                            ("b__b-2", 1), ("b__b-2", 2), ("b__b-2", 3), ("c__c-3", 1)]
    d = out / "rep-1" / "a__a-1" / "3"
    assert [(g[0], g[1], g[2]) for g in calls["grade"]] == [
        ("a__a-1", "diff --git a/x b/x\n", d / "grade" / "1"), ("a__a-1", "diff --git a/x b/x\n", d / "grade" / "2"),
        *[("c__c-3", "diff --git a/x b/x\n", out / "rep-1" / "c__c-3" / "1" / "grade" / str(n)) for n in (1, 2, 3)]]
    assert json.loads((d / "record.json").read_text())["grade_status"] == "resolved"
    s = summary(out)
    assert s["failure_types"] == {"resolved": 1, "infra_error": 2}
    assert [e["instance_id"] for e in s["excluded"]] == ["b__b-2", "c__c-3"]
    assert "DockerError" in s["excluded"][0]["failure_reason"]
    assert s["status"] == "invalid" and code != 0 and calls["sleep"] == []


def test_deterministic_infra_error_not_retried(env):
    code, out, calls = env({"a__a-1": ["mismatch"]})
    assert [c[1] for c in calls["run"]] == [1]
    s = summary(out)
    assert s["excluded"][0]["failure_type"] == "infra_error" and "BaseMismatch" in s["excluded"][0]["failure_reason"]
    assert code != 0


def test_rate_limited_backs_off_then_excluded(env):
    code, out, calls = env({"a__a-1": ["rate_limited"] * 3})
    assert [c[1] for c in calls["run"]] == [1, 2, 3]
    assert calls["sleep"] == [60, 60]
    assert summary(out)["excluded"][0]["failure_type"] == "rate_limited"


def test_out_exists_refused(env, tmp_path):
    (tmp_path / "runs" / "t13-run").mkdir(parents=True)
    code, _, calls = env({"a__a-1": ["none"]})
    assert code != 0 and calls["run"] == [] and calls["proxy"] == []


def test_missing_fp_entry_refused_before_any_container(env, tmp_path):
    (tmp_path / "bundle" / "bin" / "fp-entry").unlink()
    code, out, calls = env({"a__a-1": ["none"]})
    assert code != 0 and calls["proxy"] == [] and calls["run"] == [] and not out.exists()


def test_estimate_printed_and_declined(env, monkeypatch, capsys):
    monkeypatch.setattr("builtins.input", lambda prompt="": "n")
    code, out, calls = env({"a__a-1": ["none"]}, args=["--no-yes"])
    text = capsys.readouterr().out
    assert "Estimated cost" in text and "smoke-2026-11-26" in text  # assumed_tokens_per_run.source
    assert code != 0 and calls["proxy"] == [] and not out.exists()


def test_secret_in_output_fails(env):
    code, out, _ = env({"a__a-1": ["leak"]})
    assert summary(out)["status"] == "complete"
    assert code != 0


def test_cleanup_failure_does_not_mask_original_error(env, monkeypatch, capsys):
    def bad_cleanup(run):
        raise DockerError("rm hung")
    monkeypatch.setattr(cli, "cleanup_run", bad_cleanup)
    with pytest.raises(ValueError, match="boom"):
        env({"a__a-1": ["bug"]})
    assert "rm hung" in capsys.readouterr().err


def test_secrets_scanned_on_abnormal_end(env, capfd):
    """The output directory is scanned even on abnormal exit (traces already written may contain the key); the original exception is still raised."""
    with pytest.raises(ValueError, match="boom"):
        env({"a__a-1": ["leak"], "b__b-2": ["bug"]})
    assert "value of DASHSCOPE_API_KEY found in" in capfd.readouterr().err


def test_proxy_down_stops_before_next_task(env, tmp_path):
    """The proxy container is checked before each task: if it is not running, abort (non-zero exit); that task gets no done.json and is left for --resume (I1)."""
    with pytest.raises(DockerError, match="--resume"):
        env({"a__a-1": ["none"], "b__b-2": ["none"]}, alive=[True, True, False])  # a: before the attempt and before writing done; b: before the attempt
    out, calls = tmp_path / "runs" / "t13-run", env.calls
    assert calls["checks"] == 3 and [c[0] for c in calls["run"]] == ["a__a-1"]
    assert (out / "rep-1" / "a__a-1" / "done.json").exists()
    assert not (out / "rep-1" / "b__b-2").exists()
    assert calls["cleanup"] == ["t13-run"] and (out / "proxy.jsonl").exists()  # log saved and cleanup done as usual
    assert not (out / "summary.json").exists()


def test_proxy_down_between_attempts_no_done(env, tmp_path):
    """The proxy is also checked before a D10 retry: proxy down after attempt 1 -> no retry, no done.json, attempt 1 stays on disk, non-zero exit."""
    with pytest.raises(DockerError, match="--resume"):
        env({"a__a-1": ["infra_error", "none"]}, alive=[True, False])
    d = tmp_path / "runs" / "t13-run" / "rep-1" / "a__a-1"
    assert [c[:2] for c in env.calls["run"]] == [("a__a-1", 1)]
    assert (d / "1" / "record.json").exists() and not (d / "done.json").exists()


def test_proxy_down_after_last_attempt_no_done(env, tmp_path):
    """Checked again after the last attempt (including grading) and before writing done.json: if the proxy is down, done.json is not written."""
    with pytest.raises(DockerError, match="--resume"):
        env({"a__a-1": ["none"]}, alive=[True, False])
    d = tmp_path / "runs" / "t13-run" / "rep-1" / "a__a-1"
    assert len(env.calls["run"]) == 1 and len(env.calls["grade"]) == 1
    assert (d / "1" / "record.json").exists() and not (d / "done.json").exists()


def test_provider_access_denied_aborts_whole_eval(env, tmp_path, capfd):
    """Model service 401/403: no retry, no done.json, remaining tasks are not run; proxy log saved, scan and cleanup done as usual (author 2026-11-28)."""
    with pytest.raises(ProviderAccessError, match="--resume"):
        env({"a__a-1": ["denied", "none"], "b__b-2": ["none"]})
    out, calls = tmp_path / "runs" / "t13-run", env.calls
    assert [c[:2] for c in calls["run"]] == [("a__a-1", 1)] and calls["sleep"] == []
    d = out / "rep-1" / "a__a-1"
    assert (d / "1" / "record.json").exists() and not (d / "done.json").exists()
    assert not (out / "summary.json").exists()
    assert calls["cleanup"] == ["t13-run"] and (out / "proxy.jsonl").exists()


# ---------- repeats and minimal resume (T2-14b) ----------

def test_repeats_run_each_task_per_repeat_in_order(env, tmp_path, capsys):
    code, out, calls = env({"a__a-1": ["none"], "b__b-2": ["empty_patch"]}, args=["--repeats", "2"])
    assert code == 0
    assert [(c[0], c[5]) for c in calls["run"]] == [("a__a-1", out / "rep-1"), ("b__b-2", out / "rep-1"),
                                                   ("a__a-1", out / "rep-2"), ("b__b-2", out / "rep-2")]
    assert "4 run(s)" in capsys.readouterr().out
    for k in (1, 2):
        done = json.loads((out / f"rep-{k}" / "a__a-1" / "done.json").read_text())
        assert [d["grade_status"] for d in done] == ["resolved"]
    s = summary(out)
    assert s["runs"] == 4 and s["repeats"]["success_rates"] == [0.5, 0.5] and s["bootstrap_ci95"] == [0.0, 1.0]
    run = json.loads((out / "run.json").read_text())
    assert run == {"config_hash": s["config_hash"], "taskset_sha256": s["taskset"]["sha256"],
                   "VERSION": "abc123 pi@1.5.1 node@24.15.0", "repeats": 2}
    md = (out / "summary.md").read_text()
    assert all(w in md for w in ("Per-repeat success rates", "sample stdev", "bootstrap"))


def test_resume_skips_done_and_reruns_unfinished(env, capsys):
    scripts = {"a__a-1": ["none"], "b__b-2": ["empty_patch"]}
    code, out, calls = env(scripts, args=["--repeats", "2"])
    unfinished = out / "rep-2" / "b__b-2"
    (unfinished / "done.json").unlink()
    (unfinished / "stray.txt").write_text("half-written")
    capsys.readouterr()
    assert calls["seq"] == [("proxy", "t13-run"), ("cleanup", "t13-run")]  # fresh run: no cleanup before starting
    del calls["run"][:], calls["seq"][:]
    code, out, calls = env(scripts, args=["--repeats", "2", "--resume"])
    assert code == 0
    # resume: a force-killed previous segment may have left a proxy container with the same name, so clean up by run name once before starting the proxy
    assert calls["seq"] == [("cleanup", "t13-run"), ("proxy", "t13-run"), ("cleanup", "t13-run")]
    assert [(c[0], c[5]) for c in calls["run"]] == [("b__b-2", out / "rep-2")]
    assert "1 run(s)" in capsys.readouterr().out  # the cost estimate covers only what remains
    assert not (unfinished / "stray.txt").exists() and (unfinished / "done.json").exists()
    assert (out / "rep-1" / "b__b-2" / "1" / "record.json").exists()  # completed work is untouched
    s = summary(out)
    assert s["runs"] == 4 and s["repeats"]["success_rates"] == [0.5, 0.5]
    assert s["cost"]["runs"] == 4  # skipped runs are restored from done.json and still counted in cost
    assert len((out / "proxy.jsonl").read_text().splitlines()) == 2  # one line per segment: resume appends rather than overwrites


@pytest.mark.parametrize("key", ["config_hash", "taskset_sha256", "VERSION", "repeats", None])
def test_resume_refused_when_run_json_differs_or_missing(env, capsys, key):
    """If any run.json field differs, or run.json is missing (key=None), resume is refused and nothing is deleted."""
    code, out, calls = env({"a__a-1": ["none"]})
    run = json.loads((out / "run.json").read_text())
    if key:
        run[key] = "other"
        (out / "run.json").write_text(json.dumps(run))
    else:
        (out / "run.json").unlink()
    (out / "rep-1" / "a__a-1" / "done.json").unlink()
    del calls["run"][:], calls["proxy"][:]
    capsys.readouterr()
    code, _, calls = env({"a__a-1": ["none"]}, args=["--resume"])
    assert code == 2 and calls["run"] == [] and calls["proxy"] == []
    assert (key or "config_hash") in capsys.readouterr().err
    assert (out / "rep-1" / "a__a-1" / "1" / "record.json").exists()


# ---------- single command end to end (Docker, fake model, smoke-v1) ----------

@pytest.mark.docker
@pytest.mark.swebench
@XFAIL_T24_13
def test_end_to_end_smoke_with_fake_model(docker, bundle, fake_js, tmp_path):  # noqa: F811
    run = f"t13-{uuid.uuid4().hex[:8]}"
    fake_dir = tmp_path / "fake"
    fake_dir.mkdir()
    (fake_dir / "fake.mjs").write_bytes(fake_js.read_bytes())
    (fake_dir / "turns.json").write_text(json.dumps([
        {"kind": "toolCall", "name": "bash", "args": {"command": "echo fix > new_file.py"}, "id": "c1"},
        {"kind": "text", "chunks": ["done"]}]))
    fake = f"fp-fake-{run}"
    try:
        net = sandbox.ensure_egress_network(run)  # the proxy joins this network and reaches the fake model by container name
        r = sh("docker", "run", "-d", "--name", fake, "--label", f"fp-run={run}", "--network", net,
               "-v", f"{fake_dir}:/fake", sandbox.PROXY_IMAGE, "node", "/fake/fake.mjs", "/fake/turns.json",
               "--host", "0.0.0.0")
        assert r.returncode == 0, r.stderr
        for _ in range(100):
            line = sh("docker", "logs", fake).stdout
            if line.startswith("FAKE_LISTENING"):
                break
            time.sleep(0.2)
        port = line.split()[1].rsplit(":", 1)[1].split("/")[0]
        cfg_text = CONFIG.read_text().replace("https://dashscope.aliyuncs.com/compatible-mode/v1",
                                              f"http://{fake}:{port}/v1")
        cfg_text = cfg_text.replace("../prompts/swe-v1.txt", str(REPO / "eval" / "prompts" / "swe-v1.txt"))
        cfg_path = tmp_path / "c.yaml"
        cfg_path.write_text(cfg_text)
        envf = tmp_path / ".env"
        envf.write_text(f"DASHSCOPE_API_KEY={KEY}\n")
        out = tmp_path / run
        code = cli.main(["run", "--config", str(cfg_path), "--taskset", str(REPO / "eval/tasksets/smoke-v1.json"),
                         "--out", str(out), "--env-file", str(envf), "--yes"])
        s = summary(out)
        assert s["failure_types"] == {"unresolved": 1}, s
        assert s["status"] == "complete" and code == 0
        assert s["per_run"]["requests"]["mean"] == 2
        d = out / "rep-1" / "astropy__astropy-12907" / "1"
        assert "new_file.py" in (d / "patch.diff").read_text()
        record = json.loads((d / "record.json").read_text())
        assert record["grade_status"] == "unresolved" and record["grade_arch"] == {"linux-arm64": "arm64", "linux-x64": "amd64"}[ARCH]
        assert (d / "grade" / "1" / "grade.log").exists()
        proxy = [json.loads(l) for l in (out / "proxy.jsonl").read_text().splitlines()]
        assert len(proxy) == 2 and all((p["sampling"]["temperature"], p["sampling"]["top_p"]) == (1.0, 0.95) for p in proxy)
        assert KEY not in (out / "proxy.jsonl").read_text()  # check-secrets scans it too (exit code 0 proves it)
    finally:
        left = [sh("docker", *kind, "--filter", f"label=fp-run={run}").stdout.strip()
                for kind in (["ps", "-aq"], ["network", "ls", "-q"])]
        sandbox.cleanup_run(run)
    assert left == ["", ""], "containers or networks from this eval remain after the command finished"
