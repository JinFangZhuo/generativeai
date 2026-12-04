"""swebench grading (T2 plan Task 10, D4).

Nothing in the agent container is trusted: the patch is applied and tests run in a fresh container from the same image. The container
is on Docker's default network (pip install before tests needs the network), has no runtime bundle mounted, and cannot reach the model
proxy (the proxy only accepts fp-eval-<run> and fp-egress-<run>). Patch application, the test script, and the verdict all follow
swebench 5.0.2 run_instance; intentional differences (no SYS_ADMIN, image_assets not restored, infra problems classified as
infra_error) are listed in the deviation table of implementation note T2-10.
"""

from __future__ import annotations

import json
import tempfile
import uuid
from dataclasses import dataclass
from pathlib import Path

import docker
import requests
import urllib3
from swebench.harness.constants import APPLY_PATCH_FAIL, APPLY_PATCH_PASS
from swebench.harness.docker_utils import exec_run_with_timeout
from swebench.harness.grading import get_eval_report
from swebench.harness.run_evaluation import GIT_APPLY_CMDS
from swebench.harness.utils import make_test_spec

from .sandbox import LABEL, RUN_TIMEOUT_S, DockerError, _docker, _force_remove

PATCH_FILE = "/tmp/patch.diff"
# docker or container errors: recorded as infra_error per D10, not a model failure; urllib3 exceptions come from the SDK reading raw streams (daemon restart, connection reset)
INFRA_ERRORS = (DockerError, docker.errors.DockerException, requests.RequestException, urllib3.exceptions.HTTPError)


@dataclass
class GradeResult:
    status: str  # resolved / unresolved / patch_apply_failed / infra_error
    image: str
    image_digest: str = ""  # empty when the container was not created
    arch: str = ""  # docker architecture name, e.g. amd64, arm64


def grade(inst: dict, patch: str, out_dir: Path, run: str, timeout_s: int = 1800) -> GradeResult:
    """inst is a SWE-bench dataset row, with `image` already chosen by the caller for the local architecture; the grading container is labeled fp-run=<run>.
    The log goes to out_dir/grade.log; once tests finish, the swebench report (with per-test status) goes to out_dir/report.json; the container is removed regardless of outcome (including exceptions). Raises ValueError when image_assets is not empty."""
    spec = make_test_spec(inst)
    if spec.image_assets:
        raise ValueError(f"{spec.instance_id}: image_assets is not empty; grade does not restore image assets")
    result = GradeResult("infra_error", spec.image)
    name = f"fp-grade-{uuid.uuid4().hex[:8]}"
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "report.json").unlink(missing_ok=True)  # if tests do not finish this time, the previous report must not remain
    with open(out_dir / "grade.log", "w", encoding="utf-8", errors="replace") as log, \
            tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        (tmp / "patch.diff").write_bytes(patch.encode("utf-8", errors="surrogateescape"))
        (tmp / "eval.sh").write_text(spec.eval_script, encoding="utf-8")
        try:
            _docker("run", "-d", "--name", name, "--label", f"{LABEL}={run}",
                    spec.image, "tail", "-f", "/dev/null", timeout=RUN_TIMEOUT_S)
            result.image_digest, result.arch = _image_info(spec.image)
            result.status = _grade_in(name, spec, patch, tmp, out_dir, log, timeout_s)
        except INFRA_ERRORS as e:
            log.write(f"\ninfra_error: {type(e).__name__}: {e}\n")
        finally:
            _force_remove(name)
    return result


def _grade_in(name: str, spec, patch: str, tmp: Path, out_dir: Path, log, timeout_s: int) -> str:
    _docker("cp", str(tmp / "patch.diff"), f"{name}:{PATCH_FILE}")
    _docker("cp", str(tmp / "eval.sh"), f"{name}:/eval.sh")
    if not _apply(name, log):
        _docker("exec", name, "true")  # a broken container raises DockerError (infra_error) rather than counting as a failed patch
        log.write(f"{APPLY_PATCH_FAIL}\n")
        return "patch_apply_failed"

    client = docker.from_env(timeout=timeout_s + 60)
    try:
        output, timed_out, runtime = exec_run_with_timeout(client.containers.get(name), "/bin/bash /eval.sh", timeout_s)
    finally:
        client.close()
    log.write(output)
    if timed_out:
        log.write(f"\n\nTest timed out: exceeded {timeout_s} s (Timeout error: {timeout_s} seconds exceeded.), recorded as unresolved\n")
        return "unresolved"
    # the verdict reads only the test output (like swebench's test_output.txt), not the patch application output
    (tmp / "test_output.txt").write_text(output, encoding="utf-8")
    report = get_eval_report(spec, {"instance_id": spec.instance_id, "model_patch": patch},
                             str(tmp / "test_output.txt"), include_tests_status=True)
    log.write(f"\nTest runtime: {runtime:.2f}s\nreport: {json.dumps(report, indent=2)}\n")
    (out_dir / "report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")  # includes per-test status, read by the precheck
    entry = report[spec.instance_id]
    if entry.get("infra_failure"):  # swebench judged it an environment problem (e.g. network loss, OOM); official scoring keeps it in the denominator, here it is excluded per D10
        return "infra_error"
    return "resolved" if entry["resolved"] else "unresolved"


def _image_info(image: str) -> tuple[str, str]:
    """(digest, architecture): the first RepoDigests entry if any, otherwise the image Id (same as Sandbox.image_digest)."""
    out = _docker("image", "inspect", image, "--format", "{{json .RepoDigests}} {{.Id}} {{.Architecture}}").stdout
    digests, image_id, arch = out.strip().rsplit(" ", 2)
    return (json.loads(digests) or [image_id])[0], arch


def _apply(name: str, log) -> bool:
    """swebench's GIT_APPLY_CMDS fallback chain: restore the worktree before each retry; if all fail, check whether the patch is already applied."""
    def run(cmd: str):
        return _docker("exec", "-w", "/testbed", name, "bash", "-c", cmd, check=False)

    for attempt, cmd in enumerate(GIT_APPLY_CMDS):
        if attempt:
            run("git checkout -- . ; git clean -fd")
        r = run(f"{cmd} {PATCH_FILE}")
        log.write(f"$ {cmd} {PATCH_FILE}  (exit {r.returncode})\n{r.stdout}{r.stderr}\n")
        if r.returncode == 0:
            log.write(f"{APPLY_PATCH_PASS}\n")
            return True
    r = run(f"git apply --check --reverse {PATCH_FILE}")
    if r.returncode == 0:
        log.write(f"{APPLY_PATCH_PASS}: verified already applied\n")
        return True
    return False
