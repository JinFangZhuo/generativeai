"""Task sets: stratified sampling by repo and gold precheck (T2 plan Task 11).

Once committed, a task set file is never modified; changes ship as a new version. Records and resume checks both use
taskset_sha256. Each platform uses a single image source, pinned by digest (design 3.11): Mac arm64 uses the official
swebench arm64 images, x86 uses the image names from the dataset (author 2026-11-26: Epoch image worktrees may be
dirty, so switched to official).
"""

from __future__ import annotations

import hashlib
import json
import math
import platform
import random
import time
import uuid
from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

from .grade import INFRA_ERRORS, grade
from .repo_prep import BaseMismatch, DirtyWorktree, gold_probe_blobs, resolve_effective_base
from .sandbox import Sandbox, _docker, cleanup_run, ensure_network

DATASET = "SWE-bench/SWE-bench_Verified"
REVISION = "78f471bf655a3137b2e8a75af1501690ec009ec3"  # measured in T2-0 (implementation notes 0.2)
RUNS = Path(__file__).resolve().parents[1] / "runs"  # precheck grading logs go to eval/runs/<run>/, not into git
ATTEMPTS = 3  # infra_error retries up to 2 times with the same config; if still failing, recorded as "unmeasurable" (design 3.11)
SMOKE_GOLD_MAX_S = 600  # selection criterion (4): wall clock cap for gold grading in the smoke set


@dataclass
class PrecheckResult:
    ok: bool
    reasons: list[str]
    probe_blobs: list[str]


class _Unmeasurable(Exception):
    pass


def stratified_sample(rows: list[dict], n: int, seed: int) -> list[str]:
    """Stratify by repo: at least 1 per repo (when n is less than the number of repos, pick n repos at random by seed,
    1 each); remaining slots are allocated in proportion to each repo's row count, with the remainder distributed at
    random by seed; sampling within a repo is random by seed. The result is sorted by instance_id."""
    by_repo: dict[str, list[str]] = defaultdict(list)
    for r in rows:
        by_repo[r["repo"]].append(r["instance_id"])
    if n > len(rows):
        raise ValueError(f"n={n} exceeds {len(rows)} available rows")
    rng = random.Random(seed)
    repos = sorted(by_repo)
    if n < len(repos):
        repos = sorted(rng.sample(repos, n))
    rest = n - len(repos)
    alloc = {repo: 1 + min(rest * len(by_repo[repo]) // len(rows), len(by_repo[repo]) - 1) for repo in repos}
    left = n - sum(alloc.values())
    while left:
        open_repos = [repo for repo in repos if alloc[repo] < len(by_repo[repo])]
        for repo in rng.sample(open_repos, min(left, len(open_repos))):
            alloc[repo] += 1
            left -= 1
    return sorted(i for repo in repos for i in rng.sample(sorted(by_repo[repo]), alloc[repo]))


def local_platform() -> str:
    return "linux-arm64" if platform.machine().lower() in ("arm64", "aarch64") else "linux-x64"


def image_refs(inst: dict, platforms: list[str]) -> dict[str, str]:
    """`name@digest` per platform: arm64 is the official swebench arm64 image, x86 is the dataset's image field; the
    digest is the registry's current value."""
    names = {"linux-arm64": f"swebench/sweb.eval.arm64.{inst['instance_id'].replace('__', '_1776_')}:latest",
             "linux-x64": inst["image"]}
    refs = {}
    for plat in platforms:
        out = _docker("buildx", "imagetools", "inspect", names[plat], "--format", "{{json .Manifest}}").stdout
        refs[plat] = f"{names[plat].rsplit(':', 1)[0]}@{json.loads(out)['digest']}"
    return refs


def _with_retries(fn):
    """Retry infra failures up to 2 times with the same config (design 3.11). Return (result, None), or
    (None, unmeasurable reason) if still failing."""
    last = ""
    for attempt in range(1, ATTEMPTS + 1):
        try:
            return fn(attempt), None
        except (_Unmeasurable, *INFRA_ERRORS) as e:
            last = f"{type(e).__name__}: {e}"
    return None, f"unmeasurable: infra_error in all {ATTEMPTS} attempts; last: {last}"


def _image_checks(inst: dict, bundle, run: str, out: Path) -> list[str]:
    """In a task container with the runtime bundle mounted (internal network), check: the worktree is clean at start,
    base_commit is HEAD or an ancestor, and node --version succeeds. A dirty worktree and BaseMismatch are deterministic
    properties of the image, so precheck records the reason and excludes without retrying (author 2026-11-26; in Task 12
    real runs BaseMismatch is still infra_error). Docker errors are raised as usual and retried by precheck."""
    reasons = []
    ensure_network(run)
    out.mkdir(parents=True, exist_ok=True)
    with Sandbox(run, inst["image"], bundle, out) as sb:
        try:
            resolve_effective_base(sb, "/testbed", inst["base_commit"])
        except (DirtyWorktree, BaseMismatch) as e:
            reasons.append(str(e))
        code, text = sb.exec("/fp/node/bin/node --version", timeout_s=60)
    if code != 0 or not text.startswith("v"):
        reasons.append(f"node --version with bundle failed ({code}): {text.strip()[-500:]}")
    return reasons


def precheck(inst: dict, bundle, max_gold_s: float | None = None) -> PrecheckResult:
    """First run cheap image checks (clean worktree, effective base, node --version succeeds with the bundle mounted);
    exclude without grading if they fail. Then apply selection criteria (1) gold patch -> resolved, (2) with an empty
    patch every FAIL_TO_PASS test fails, (4) when max_gold_s is set (smoke set) gold grading wall clock does not exceed
    it. inst["image"] is chosen by the caller for this host's platform (name@digest); grading, like real grading, does
    not add SYS_ADMIN. Each unmet criterion records one reason; on pass, gold probes are collected. Infra failures retry
    2 times; if still failing, return "unmeasurable"."""
    run = f"precheck-{uuid.uuid4().hex[:8]}"

    def once(attempt: int) -> PrecheckResult:
        try:
            return _precheck_once(inst, bundle, run, RUNS / run / inst["instance_id"] / f"attempt-{attempt}", max_gold_s)
        finally:
            cleanup_run(run)

    result, why = _with_retries(once)
    return result or PrecheckResult(False, [why], [])


def _precheck_once(inst: dict, bundle, run: str, out: Path, max_gold_s: float | None) -> PrecheckResult:
    iid = inst["instance_id"]
    reasons = _image_checks(inst, bundle, run, out / "sandbox")  # the image is pulled at container start, so gold wall clock excludes the pull
    if reasons:
        return PrecheckResult(False, reasons, [])
    start = time.monotonic()
    gold = grade(inst, inst["patch"], out / "gold", run, timeout_s=int(max_gold_s or 1800))
    gold_s = time.monotonic() - start
    if gold.status == "infra_error":
        raise _Unmeasurable(f"gold grading infra_error (log: {out / 'gold' / 'grade.log'})")
    if gold.status != "resolved":
        reasons.append(f"gold patch: expected resolved, got {gold.status} (log: {out / 'gold' / 'grade.log'})")
    if max_gold_s is not None and gold_s > max_gold_s:
        reasons.append(f"gold grading wall clock {gold_s:.0f}s exceeds {max_gold_s:.0f}s")

    empty = grade(inst, "", out / "empty", run)
    if empty.status == "infra_error":
        raise _Unmeasurable(f"empty-patch grading infra_error (log: {out / 'empty' / 'grade.log'})")
    report = out / "empty" / "report.json"
    # swebench reports omit tests_status when the log has no parseable test output
    status = json.loads(report.read_text())[iid].get("tests_status") if report.exists() else None
    passing = status["FAIL_TO_PASS"]["success"] if status else None
    if empty.status != "unresolved" or passing is None or passing:
        reasons.append(f"empty patch: expected unresolved with every FAIL_TO_PASS failing, got {empty.status}, "
                       f"FAIL_TO_PASS passing: {'no tests_status in report' if passing is None else passing}")
    blobs = [] if reasons else gold_probe_blobs({**inst, "run": run})  # excluded instances need no probes; raises if the gold patch does not apply
    return PrecheckResult(not reasons, reasons, blobs)


def build_taskset(name: str, version: int, rows: list[dict], n: int, seed: int, bundle, out: Path) -> None:
    """Sample n*1.5 candidates (rounded up, capped at the available rows) and precheck each, then stratify-sample n of
    the passing candidates with the same seed and write the task set. If fewer than n pass (including all unmeasurable),
    raise without writing a file; never overwrite an existing file. Names starting with smoke are smoke sets.
    Smoke sets record arm64 and x86 name@digest; dev sets record only x86 and don't resolve arm64, so they can only be
    finalized on x86 (author, 2026-11-26)."""
    smoke = name.startswith("smoke")
    platforms = ["linux-arm64", "linux-x64"] if smoke else ["linux-x64"]
    if local_platform() not in platforms:
        raise ValueError(f"taskset {name!r} records only x86 images; build it on x86, not {local_platform()}")
    by_id = {r["instance_id"]: r for r in rows}
    candidates = stratified_sample(rows, min(math.ceil(n * 1.5), len(rows)), seed)  # precheck all rows when fewer than n*1.5 are available
    max_gold_s = SMOKE_GOLD_MAX_S if smoke else None
    images, results = {}, {}
    for iid in candidates:
        images[iid], why = _with_retries(lambda _: image_refs(by_id[iid], platforms))  # resolving the digest counts as pull-type infra
        results[iid] = (PrecheckResult(False, [why], []) if why else
                        precheck({**by_id[iid], "image": images[iid][local_platform()]}, bundle, max_gold_s))
    passed = [iid for iid in candidates if results[iid].ok]
    excluded = [{"id": iid, "reasons": results[iid].reasons} for iid in candidates if not results[iid].ok]
    if len(passed) < n:
        raise RuntimeError(f"only {len(passed)} of {len(candidates)} candidates passed precheck, need {n}: "
                           f"{json.dumps(excluded, ensure_ascii=False)}")
    chosen = stratified_sample([by_id[iid] for iid in passed], n, seed)
    doc = {
        "name": name,
        "version": version,
        "dataset": DATASET,
        "revision": REVISION,
        "seed": seed,
        "created": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "selection": {"method": "stratified by repo", "n": n, "candidates": candidates,
                      "precheck_platform": local_platform(), "gold_max_s": max_gold_s},
        "precheck": {"passed": passed, "excluded": excluded},
        "instance_ids": chosen,
        "images": {iid: images[iid] for iid in chosen},
        "probe_blobs": {iid: results[iid].probe_blobs for iid in chosen},
    }
    with Path(out).open("x", encoding="utf-8") as f:  # committed task sets are never changed; changes ship as a new version
        f.write(json.dumps(doc, indent=2, ensure_ascii=False) + "\n")


def taskset_sha256(path) -> str:
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()
