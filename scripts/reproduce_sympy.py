"""Verify SWE-bench instance sympy__sympy-13877 in an isolated temporary tree."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import tempfile
from urllib.request import urlretrieve

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "studio" / "public"
CASE = json.loads((PUBLIC / "results.js").read_text(encoding="utf8").split("=", 1)[1].strip().rstrip(";"))
SHA256 = "dcb24eb6708e855f1458c633fed28cc285686b67b12d870b3dfff13e1c18a4fc"
SUITE = "sympy/matrices/tests/test_matrices.py"
PROBE = """
import json
from sympy import Matrix, symbols
a = symbols("a")
values = {}
for n in range(3, 9):
    try:
        values[n] = str(Matrix([[i + a*j for i in range(n)] for j in range(n)]).det().expand())
    except Exception as exc:
        values[n] = type(exc).__name__ + ": " + str(exc)
print(json.dumps(values))
"""


def test(folder, stage):
    env = dict(os.environ, PYTEST_DISABLE_PLUGIN_AUTOLOAD="1", PYTHONIOENCODING="utf8")
    python = [sys.executable] + (["-S"] if sys.flags.no_site else []) + ["-W", "ignore"]
    values = json.loads(subprocess.check_output(python + ["-c", PROBE], cwd=folder, env=env))
    names = CASE["failToPass"] + CASE["passToPass"]
    cmd = python + ["-m", "pytest", "-v", "--color=no", "--tb=short", "--disable-warnings"]
    run = subprocess.run(cmd + [SUITE + "::" + n for n in names], cwd=folder, env=env,
                         stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=600)
    log = run.stdout.decode("utf8", "replace")
    tests = dict(re.findall(r"test_matrices.py::(\w+) +(PASSED|FAILED|ERROR|SKIPPED|XFAIL|XPASS)", log))
    failures = CASE["failToPass"] if stage == "before" else []
    expected = {n: "FAILED" if n in failures else "PASSED" for n in names}
    if run.returncode != int(bool(failures)) or tests != expected or values != CASE[stage]["values"]:
        print(log[-3500:], values)
        raise SystemExit(stage + " did not match the saved result. Check Python and dependency versions.")
    print(f"{stage}: {len(names)-len(failures)}/{len(names)} passed, size 6 = {values['6']}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, help="pre-downloaded SymPy tar.gz")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="fp-sympy-") as work:
        archive = args.archive or Path(work) / "sympy.tar.gz"
        if args.archive is None:
            urlretrieve("https://codeload.github.com/sympy/sympy/tar.gz/" + CASE["base"], archive)
        if hashlib.sha256(archive.read_bytes()).hexdigest() != SHA256:
            raise SystemExit("Archive checksum mismatch. Use the pinned SymPy base revision.")
        with tarfile.open(archive) as tar:
            tar.extractall(work, **({"filter": "data"} if hasattr(tarfile, "data_filter") else {}))
        folder = Path(work) / ("sympy-" + CASE["base"])
        for stage, patch in [("before", ROOT / "results/sympy/tests.diff"), ("after", PUBLIC / "sympy-13877.patch")]:
            subprocess.run(["git", "apply", "--no-index", str(patch)], cwd=folder, check=True,
                           env=dict(os.environ, GIT_CEILING_DIRECTORIES=str(Path(work).resolve())))
            test(folder, stage)


if __name__ == "__main__":
    main()
