"""Eval container sandbox and networks (T2 plan Task 8, D1).

- One internal network fp-eval-<run> per eval: task containers attach only to it, so they cannot reach the internet or the host.
- The model proxy container fp-proxy-<run> attaches both to the internal network (alias fp-model-proxy) and to a per-run egress network
  fp-egress-<run> (plain bridge), but not to the default network: grading containers run the agent's patch and tests on the default
  network and must not be able to reach the proxy.
  API keys are passed to it only via `-e VAR_NAME` from the subprocess environment, never in command-line arguments.
- When docker hangs, DockerError is always raised after a time limit (the caller classifies it as an infrastructure error).
- All containers and networks created by this eval carry the label fp-run=<run>; after a crash, cleanup_run removes them by label.
"""

from __future__ import annotations

import json
import os
import subprocess
import time
import uuid
from dataclasses import dataclass
from pathlib import Path

# node:24-slim, digest as pulled locally on 2026-11-25 (Task 0 did not record a digest; pinned in Task 8)
PROXY_IMAGE = "node:24-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530"
PROXY_SCRIPT = Path(__file__).resolve().parents[1] / "runtime" / "model-proxy.mjs"
PROXY_ALIAS = "fp-model-proxy"
PROXY_PORT = 8080
LABEL = "fp-run"
RUN_TIMEOUT_S = 1800  # docker run includes the pull on first use of an image
RM_TIMEOUT_S = 30
CLEANUP_RM_TIMEOUT_S = 300  # cleanup_run removes all containers of a run at once; under heavy load this can exceed 60 s
PROXY_READY_S = 30


class DockerError(RuntimeError):
    pass


def _docker(*args: str, env: dict | None = None, timeout: float = 60, check: bool = True) -> subprocess.CompletedProcess:
    try:
        r = subprocess.run(["docker", *args], capture_output=True, text=True, env=env, timeout=timeout)
    except subprocess.TimeoutExpired:
        raise DockerError(f"docker {args[0]} timed out after {timeout:g}s") from None
    if check and r.returncode != 0:
        raise DockerError(f"docker {args[0]} failed ({r.returncode}): {r.stderr.strip()}")
    return r


def network_name(run: str) -> str:
    return f"fp-eval-{run}"


def _ensure_net(name: str, run: str, *flags: str) -> str:
    if _docker("network", "inspect", name, check=False).returncode != 0:
        _docker("network", "create", *flags, "--label", f"{LABEL}={run}", name)
    return name


def ensure_network(run: str) -> str:
    """Create the internal network (reuse it if it exists) and return its name."""
    return _ensure_net(network_name(run), run, "--internal")


def ensure_egress_network(run: str) -> str:
    """Create the per-run egress network fp-egress-<run> (plain bridge; reuse it if it exists) and return its name."""
    return _ensure_net(f"fp-egress-{run}", run)


def _force_remove(name: str) -> None:
    """docker rm -f; if docker hangs, give up after a short time limit (label-based cleanup_run is the fallback) without masking the exception the caller is handling."""
    try:
        _docker("rm", "-f", name, check=False, timeout=RM_TIMEOUT_S)
    except DockerError:
        pass


@dataclass
class ProxyHandle:
    name: str

    def running(self) -> bool:
        """Whether the proxy container is still running (a missing container counts as not running)."""
        return _docker("inspect", "-f", "{{.State.Running}}", self.name, check=False).stdout.strip() == "true"

    def logs(self) -> list[dict]:
        """Request log lines from the proxy's stdout (one JSON object per line)."""
        out = _docker("logs", self.name).stdout
        return [json.loads(line) for line in out.splitlines() if line.startswith("{")]


def start_proxy(run: str, routes: dict, env: dict) -> ProxyHandle:
    """Start the model proxy container. routes: see FP_PROXY_ROUTES in model-proxy.mjs; env maps key variable names to values and is passed only to the proxy."""
    name = f"fp-proxy-{run}"
    net = ensure_network(run)
    egress = ensure_egress_network(run)
    child_env = {**os.environ, **env, "FP_PROXY_ROUTES": json.dumps(routes)}
    passthrough = [a for k in ["FP_PROXY_ROUTES", *env] for a in ("-e", k)]
    _docker(
        "create", "--name", name, "--label", f"{LABEL}={run}",
        "--network", net, "--network-alias", PROXY_ALIAS,
        *passthrough, PROXY_IMAGE, "node", "/model-proxy.mjs",
        env=child_env, timeout=600,  # includes the pull on first use of the proxy image
    )
    try:
        _docker("cp", str(PROXY_SCRIPT), f"{name}:/model-proxy.mjs")
        _docker("network", "connect", egress, name)
        _docker("start", name)
        deadline = time.monotonic() + PROXY_READY_S
        left = lambda: max(deadline - time.monotonic(), 0.1)  # each docker call is also bounded by the readiness limit
        while time.monotonic() < deadline:
            r = _docker("logs", name, check=False, timeout=left())
            if "model-proxy listening on" in r.stderr:
                return ProxyHandle(name)
            if _docker("inspect", "-f", "{{.State.Running}}", name, check=False, timeout=left()).stdout.strip() == "false":
                raise DockerError(f"model proxy exited: {r.stderr.strip()}")
            time.sleep(0.2)
        raise DockerError("model proxy did not become ready")
    except BaseException:
        _force_remove(name)
        raise


class Sandbox:
    """One container per task per repeat; always removed when leaving the context (including on exceptions)."""

    def __init__(self, run: str, image: str, bundle: Path, out_dir: Path):
        self.run = run
        self.image = image
        self.bundle = Path(bundle).resolve()
        self.out_dir = Path(out_dir).resolve()
        self.name = f"fp-task-{run}-{uuid.uuid4().hex[:8]}"
        self.id = ""

    def __enter__(self) -> "Sandbox":
        try:
            r = _docker(
                "run", "-d", "--name", self.name, "--label", f"{LABEL}={self.run}",
                "--network", network_name(self.run),
                "-v", f"{self.bundle}:/fp:ro", "-v", f"{self.out_dir}:/fp-out",
                self.image, "sleep", "infinity",
                timeout=RUN_TIMEOUT_S,
            )
        except BaseException:
            self.kill()  # start failed or timed out: the container may already exist, so remove it by name
            raise
        self.id = r.stdout.strip()
        return self

    def exec(self, cmd: str | list[str], timeout_s: float) -> tuple[int, str]:
        """Run inside the container; a string runs via bash -c. Returns (exit code, stdout+stderr); 124 on timeout.
        A timeout only ends the docker exec client; processes in the container may keep running, and removing the container is the fallback."""
        argv = ["bash", "-c", cmd] if isinstance(cmd, str) else list(cmd)
        try:
            r = subprocess.run(["docker", "exec", self.id, *argv], stdout=subprocess.PIPE,
                               stderr=subprocess.STDOUT, text=True, errors="replace", timeout=timeout_s)
        except subprocess.TimeoutExpired as e:
            out = e.stdout.decode(errors="replace") if isinstance(e.stdout, bytes) else (e.stdout or "")
            return 124, out
        return r.returncode, r.stdout

    def entry_cmd(self, runner_args: list[str]) -> list[str]:
        return ["docker", "exec", "-i", self.id, "/fp/bin/fp-entry", *runner_args]

    def image_digest(self) -> str:
        r = _docker("image", "inspect", self.image, "--format", "{{json .RepoDigests}} {{.Id}}")
        digests, image_id = r.stdout.strip().rsplit(" ", 1)
        repo_digests = json.loads(digests) or []
        return repo_digests[0] if repo_digests else image_id

    def kill(self) -> None:
        _force_remove(self.name)

    def __exit__(self, *exc) -> None:
        self.kill()


def cleanup_run(run: str) -> None:
    """Remove all containers and networks of this eval by label. If removing containers fails (including timeout), still remove networks, then raise DockerError at the end."""
    error = None
    ids = _docker("ps", "-aq", "--filter", f"label={LABEL}={run}").stdout.split()
    if ids:
        try:
            _docker("rm", "-f", *ids, timeout=CLEANUP_RM_TIMEOUT_S)
        except DockerError as e:
            error = e
    nets = _docker("network", "ls", "-q", "--filter", f"label={LABEL}={run}").stdout.split()
    for n in nets:
        _docker("network", "rm", n, check=False)
    if error:
        raise error
