"""Shared fixtures for docker tests: Docker availability, local architecture, runtime bundle, instance images."""

import platform
import shutil
import subprocess
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]

ARCH = {"x86_64": "linux-x64", "amd64": "linux-x64", "aarch64": "linux-arm64", "arm64": "linux-arm64"}[
    platform.machine().lower()
]
# instance verified in Task 0; x86 uses the official swebench image (platform change P1)
REQUESTS_IMAGE = {
    "linux-x64": "swebench/sweb.eval.x86_64.psf_1776_requests-2317:latest",
    "linux-arm64": "swebench/sweb.eval.arm64.psf_1776_requests-2317:latest",
}[ARCH]


def docker_available() -> bool:
    if shutil.which("docker") is None:
        return False
    return subprocess.run(["docker", "info"], capture_output=True).returncode == 0


@pytest.fixture(scope="session")
def docker():
    if not docker_available():
        pytest.skip("Docker not available")


@pytest.fixture(scope="session")
def bundle(docker) -> Path:
    r = subprocess.run(
        ["bash", str(REPO / "scripts" / "build-eval-bundle.sh"), ARCH],
        cwd=REPO, capture_output=True, text=True, timeout=1800,
    )
    assert r.returncode == 0, f"failed to build runtime bundle:\n{r.stdout}\n{r.stderr}"
    out = REPO / "eval" / ".cache" / f"bundle-{ARCH}"
    assert out.is_dir()
    return out
