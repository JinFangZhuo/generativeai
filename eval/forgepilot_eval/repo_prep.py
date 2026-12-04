"""Effective base, repo history truncation and self-check, patch extraction (T2 plan Task 9, acceptance 8, Review Focus 2, 3).

Effective base (author decision 2026-11-25) = the repo HEAD at container start: in swebench images HEAD is an
extra commit `SWE-bench` (environment setup) on top of base_commit; in Epoch images HEAD is base_commit itself
(implementation notes 0.8a). Grading also applies patches on this HEAD, so truncation, self-check, patch extraction
and gold blobs all use the effective base, not the dataset's base_commit.
"""

from __future__ import annotations

import base64
import shlex
import subprocess
import uuid

from .sandbox import LABEL, DockerError, Sandbox

KEEP_REF = "refs/heads/fp-base"
EMPTY_BLOB = "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391"
GIT_TIMEOUT_S = 900  # gc on large repos (django has ~50k commits) takes time


class BaseMismatch(RuntimeError):
    """base_commit is neither HEAD nor an ancestor of it; this run is recorded as infra_error."""


class DirtyWorktree(RuntimeError):
    """The worktree has uncommitted changes at container start: they would leak into the agent patch, so precheck excludes such instances (author, 2026-11-26)."""


class HistoryLeak(RuntimeError):
    """Post-truncation self-check failed; the task is not run and is recorded as infra_error."""

    def __init__(self, issues: list[str]):
        super().__init__("history truncation check failed:\n" + "\n".join(issues))
        self.issues = issues


def _git(sb: Sandbox, repo: str, args: str, timeout_s: float = GIT_TIMEOUT_S) -> tuple[int, str]:
    return sb.exec(f"git -C {shlex.quote(repo)} {args}", timeout_s=timeout_s)


def _git_ok(sb: Sandbox, repo: str, args: str, timeout_s: float = GIT_TIMEOUT_S) -> str:
    code, out = _git(sb, repo, args, timeout_s)
    if code != 0:
        raise RuntimeError(f"git {args} failed ({code}): {out.strip()[-2000:]}")
    return out


def resolve_effective_base(sb: Sandbox, repo: str, base_commit: str) -> str:
    """Return HEAD. Raise DirtyWorktree if the worktree has uncommitted changes (including untracked files);
    raise BaseMismatch if base_commit is not HEAD or an ancestor of it (including when the commit is missing)."""
    dirty = _git_ok(sb, repo, "status --porcelain", 300).strip()
    if dirty:
        raise DirtyWorktree(f"worktree at {repo} has uncommitted changes at container start: {dirty[:1000]}")
    head = _git_ok(sb, repo, "rev-parse --verify 'HEAD^{commit}'", 60).strip()
    code, out = _git(sb, repo, f"merge-base --is-ancestor {shlex.quote(base_commit)} HEAD", 300)
    if code != 0:
        raise BaseMismatch(f"base_commit {base_commit} is not HEAD ({head}) or its ancestor: {out.strip()}")
    return head


def truncate_history(sb: Sandbox, repo: str, eff_base: str, probe_blobs: list[str]) -> None:
    """Keep only the fp-base branch (pointing at the effective base) and its history, delete all other refs and
    unreachable objects, then self-check; raise HistoryLeak on failure.

    probe_blobs is required: the gold blobs from the task set, also checked after truncation (T2-9 deviation,
    confirmed by the author 2026-11-25).
    """
    q = shlex.quote(repo)
    base = shlex.quote(eff_base)
    script = f"""
set -eo pipefail
cd {q}
git checkout -q -B fp-base {base}
for r in $(git remote); do git remote remove "$r"; done
git for-each-ref --format='delete %(refname)' | {{ grep -v ' {KEEP_REF}$' || true; }} | git update-ref --no-deref --stdin
# Broken refs invisible to for-each-ref (the requests x86 image has refs/remotes/origin/HEAD pointing at all zeros): delete the files directly
find .git/refs -mindepth 1 \\( -type f -o -type l \\) ! -path .git/{KEEP_REF} -delete
find .git/refs -mindepth 2 -type d -empty -delete
if [ -f .git/packed-refs ]; then
  awk '/^#/ || $2 == "{KEEP_REF}"' .git/packed-refs > .git/packed-refs.fp && mv .git/packed-refs.fp .git/packed-refs
fi
test "$(git rev-parse --verify {KEEP_REF})" = {base}
rm -f .git/ORIG_HEAD .git/FETCH_HEAD .git/MERGE_HEAD .git/CHERRY_PICK_HEAD .git/REVERT_HEAD
git reflog expire --expire=now --expire-unreachable=now --all
git gc --prune=now --quiet
"""
    code, out = sb.exec(script, timeout_s=GIT_TIMEOUT_S)
    if code != 0:
        raise HistoryLeak([f"truncation failed ({code}): {out.strip()[-2000:]}"])
    issues = verify_truncated(sb, repo, eff_base, probe_blobs)
    if issues:
        raise HistoryLeak(issues)


def verify_truncated(sb: Sandbox, repo: str, eff_base: str, probe_blobs: list[str]) -> list[str]:
    """Return all remaining issues; an empty list means the check passed."""
    issues: list[str] = []
    base = shlex.quote(eff_base)

    code, out = _git(sb, repo, f"rev-list --all --not {base}")
    if code != 0:
        issues.append(f"rev-list failed ({code}): {out.strip()[-500:]}")
    else:
        issues += [f"commit not in effective base history: {c}" for c in out.split()]

    # stderr is not parsed (warnings about broken refs are reported by rev-list and fsck)
    code, out = _git(sb, repo, "for-each-ref --format='%(refname)' 2>/dev/null", 120)
    if code != 0:
        issues.append(f"for-each-ref failed ({code}): {out.strip()[-500:]}")
    else:
        issues += [f"extra ref: {r}" for r in out.split() if r != KEEP_REF]

    # --connectivity-only: don't check object content format. The requests image history has old commits with
    # badTimezone, so a full fsck exits with 6, which is not a leak; the connectivity check still lists unreachable
    # objects, and connectivity errors such as missing objects still exit non-zero.
    code, out = _git(sb, repo, "fsck --connectivity-only --unreachable --no-reflogs --no-progress")
    if code != 0:
        issues.append(f"fsck failed ({code}): {out.strip()[-500:]}")
    else:
        issues += [f"fsck: {line}" for line in out.splitlines() if line.strip()]

    for b in probe_blobs:
        code, _ = _git(sb, repo, f"cat-file -e {shlex.quote(b)}", 60)
        if code == 0:
            issues.append(f"probe blob present: {b}")
    return issues


def extract_patch(sb: Sandbox, repo: str, eff_base: str) -> str:
    """Run `git add -A`, then take `git diff --cached --binary <effective base>` (includes new and binary files;
    files ignored by .gitignore are excluded).

    The patch is transferred as base64 so stderr can't mix in and non-UTF-8 content isn't rewritten; non-UTF-8 bytes
    are preserved via surrogateescape, and writing with `errors="surrogateescape"` restores the original bytes.
    """
    q = shlex.quote(repo)
    script = (f"set -o pipefail; cd {q} && git add -A 2>/tmp/fp-patch.err"
              f" && git diff --cached --binary --no-color --no-ext-diff {shlex.quote(eff_base)} 2>>/tmp/fp-patch.err"
              " | base64 -w0 || { echo; echo FP_PATCH_ERR; cat /tmp/fp-patch.err; exit 1; }")
    code, out = sb.exec(script, timeout_s=300)
    if code != 0:
        raise RuntimeError(f"extract_patch failed ({code}): {out.strip()[-2000:]}")
    return base64.b64decode(out.strip()).decode("utf-8", errors="surrogateescape")


_GOLD_SCRIPT = r"""
set -eo pipefail
cd "$1"
cat > /tmp/gold.patch
git apply /tmp/gold.patch 2>/dev/null || patch --batch --fuzz=5 -p1 -i /tmp/gold.patch >/dev/null
git add -A
git diff --cached --raw --no-abbrev HEAD | awk '$5 !~ /^D/ {print $4}' | sort -u > /tmp/new.txt
git rev-list --objects HEAD | cut -d' ' -f1 | sort -u > /tmp/base.txt
comm -23 /tmp/new.txt /tmp/base.txt
"""


def gold_probe_blobs(inst: dict) -> list[str]:
    """Apply the gold patch to the effective base (HEAD at image start) and return the new blob hash of every file
    the patch changes.

    inst fields: `image` (instance image), `patch` (gold patch text), `repo_path` (repo path in the container,
    default `/testbed`), optional `run` (the container's fp-run label value, default `gold-probe`).
    The temporary container uses `--network none` and is removed afterwards. The patch is applied with `git apply`
    first, falling back to `patch --batch --fuzz=5 -p1` (same fallback idea as swebench); if both fail, raise
    DockerError. Deleted files have no new blob; the empty blob and blobs already in the effective base history are
    not probes (they are expected to remain after truncation, otherwise the self-check would false-alarm). Only
    called during precheck (Task 11); the result is stored in the task set.
    """
    repo = inst.get("repo_path", "/testbed")  # not `repo`: in dataset rows `repo` is the GitHub name
    name = f"fp-gold-{uuid.uuid4().hex[:8]}"
    r = subprocess.run(
        ["docker", "run", "--rm", "-i", "--name", name, "--label", f"{LABEL}={inst.get('run', 'gold-probe')}",
         "--network", "none", inst["image"], "bash", "-c", _GOLD_SCRIPT, "gold", repo],
        input=inst["patch"].encode("utf-8", errors="surrogateescape"), capture_output=True, timeout=1800,
    )
    if r.returncode != 0:
        raise DockerError(f"gold patch probe failed ({r.returncode}): {r.stderr.decode(errors='replace').strip()[-2000:]}")
    return [b for b in r.stdout.decode().split() if b != EMPTY_BLOB]
