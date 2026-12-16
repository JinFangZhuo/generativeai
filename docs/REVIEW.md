# Reviewing ForgePilot

[Installation and walkthrough](../README.md) · [Methods and results](REPRODUCING.md) · [English video](../demo/ForgePilot_MyVoice_EN.mp4)

## Demo walkthrough

The 3 min 58 s Chrome recording uses Playwright to operate the workbench. The coupon repair runs with a scripted agent and real Python tests. The SymPy explorer shows a saved SWE-bench case. The timestamps below match the English video at normal playback speed.

| Video time | Try it yourself | Expected observation |
|---|---|---|
| 0:08 | Create a high-priority coupon repair ticket | The ticket describes a $15 overcharge. |
| 0:33 | Search for `apply_discount` in Code and pin its caller and definition | The notebook preserves file, line and text. Fold and restore either reference. |
| 1:26 | Start a repair and inspect the baseline | All six old tests pass even with the defect. |
| 1:48 | Review the proposed tests, approve them and inspect the edit | The engine waits for a second decision. Try blocking it on another run. |
| 2:13 | Open Tests and Changes | Two tests turn from red to green. Inspect the new test file and one-line calculation change. |
| 2:36 | Open the stale pricing reference, refresh it and save a draft | The draft requires passing checks and current references. Download both files. |
| 3:20 | Look up SymPy, select size six and switch to the patched result | The error becomes zero. Filter the 111 tests by `determinant` and inspect the diff. |

**Other paths.** Use **New agent run** to ask a code question with a configured provider. **Code review · my files** supports local source inspection and review notes. **Eval traces** exposes captured model runs. The agent's scripted example, the historical traces and provider-backed runs are labeled separately. The local notebook's fold control changes the display. The cost study evaluates a separate context policy offline.

## Reproduce the recorded scores

Run `python scripts/swebench_results.py` for the offline analysis. The [paired results](../results/swebench/) show which tasks changed outcome. The [archive check](REPRODUCING.md#online-study) validates the table against the original logs and grades.

## Environment

| Component | Required for | Tested or pinned version |
|---|---|---|
| Git and Node.js | Console, engine and tools | Git 2.45 on Windows, Node 24 on Ubuntu and 26 on Windows |
| pnpm | Root installation | 10.34.9, [lockfile](../pnpm-lock.yaml) |
| Python | Coupon tests | Python 3 with standard-library `unittest` |
| Python | Replay and analysis | 3.10+ for replay. Python 3.12 for reported timings. Install pytest and the zstd command for the analysis tests. |
| Python | Historical SymPy revision | Dedicated 3.8.19 environment with [two pinned dependencies](REPRODUCING.md#sympy-repair) |
| Chrome and npm | Browser automation only | Installed Google Chrome and [playwright-core 1.66.0](../studio/package-lock.json) |
| Ubuntu or WSL | Full engine tests | Bash, GNU grep, Git and support for symbolic links, FIFOs and process groups |

Start with the [root setup](../README.md#run-the-workbench). No provider, Docker service or package download is required to explore the extracted offline workbench. For live provider configuration, see [Console](../console/README.md). The only optional model path variable is `FP_MODELS`. Set it to a local pi model configuration outside the repository.

## Validation

A clean Ubuntu checkout passed 626 engine tests across 34 files, five workbench tests, nine verdict tests and the checkout integration test. The Windows run also passed the browser suite and 83 compaction tests. Five additional tests check the SWE-bench analysis. [Continuous checks](../.github/workflows/course-checks.yml) cover the engine, checkout, saved evidence and offline calculations without a model key.

Run these commands in the repository root after installing dependencies. Use a Python 3.10+ interpreter for the last three lines.

```bash
pnpm typecheck
pnpm build
pnpm test:workbench
pnpm test:verification
pnpm test:checkout
pnpm verify:results
python scripts/swebench_results.py
python scripts/offline-compaction/replay.py
python scripts/offline-compaction/benchmark.py --repeats 3
```

For the complete TypeScript engine tests and the Python analysis suite, run in Ubuntu. If using WSL, clone into the Linux filesystem and install dependencies there.

```bash
pnpm exec vitest run --maxWorkers=2 --minWorkers=1 --testTimeout=15000
python3 -m venv .venv
.venv/bin/python -m pip install pytest
.venv/bin/python -m pytest -q eval/tests/test_offline_compaction*.py eval/tests/test_swebench_results.py
```

For the browser suite, leave `pnpm start` running at its default address. Run these commands in a second terminal. The Chrome context is temporary and uses no personal browser profile.

```bash
npm ci --prefix studio --ignore-scripts
pnpm test:browser
```

## Evidence by assessment criterion

| Criterion | Review location | How to check |
|---|---|---|
| Code organization | [Engine packages](../packages/), [Console](../console/), [workbench](../studio/) | The runner, HTTP adapter, pure verification logic and UI have separate entry points. |
| Documentation | [README](../README.md), [Console reference](../console/README.md), [experiment guide](REPRODUCING.md) | Trace one issue from setup through a downloadable patch. |
| Unit tests and error handling | [Verdict tests](../studio/verification.test.mjs) and [ticket tests](../studio/workbench.test.cjs) | `pnpm test:verification` checks missing results, timeouts, runner errors and regressions. |
| Code optimization | [Event projection](../studio/public/lab-core.js) | Each poll indexes decisions and tool results by call ID in a single pass, avoiding a full event scan for every call. |
| Proposed features | [Tasks and review](../studio/public/workbench.js), [run controls](../studio/public/actions.js), [model console](../console/public/app.js) | Ask a code question, approve a repair and inspect review evidence. The workbench exports a local PR draft. |
| Robust error handling | [Server](../console/server.ts) and [browser checks](../studio/check-workbench.mjs) | Invalid JSON returns 400 and oversized payloads return 413. A corrupt browser store opens a temporary session without overwriting the original. |
| Performance | [Streaming simulation](../scripts/offline-compaction/cache_sim.py) | Compare timings and check exact agreement on 2,490 cases with [benchmark.py](../scripts/offline-compaction/benchmark.py). |
| Integration tests | [Engine](../tests/integration/), [checkout](../studio/checkout.test.mjs) and [Chrome](../studio/test.mjs) | Exercise the approval and rejection paths, test execution, responsive layouts and video seeking. |
| Reproducible experiments | [SWE-bench](../scripts/swebench_results.py), [replay](../scripts/offline-compaction/replay.py) and [SymPy](../scripts/reproduce_sympy.py) | Recompute 52 outcomes, compare five context policies and run the 111 local tests on both versions. |
| Experimental setup | [Provenance and parameters](REPRODUCING.md#inputs-and-assumptions) | Check the dataset revision, digest, selection rule and token pricing. |
| Results | [Policy comparison](REPRODUCING.md#results) and [saved results](../results/) | Separate simulated costs, executable regression tests and [measured online results](../results/swebench/). |
| Analysis scripts and notebook | [Notebook](../results/analysis.ipynb) and [scripts](../scripts/offline-compaction/) | Run every cell to recalculate estimates and uncertainty. |
| Installation | [Installation commands](../README.md#run-the-workbench) | Clone the repository, install the locked dependencies and build. |
| Environment | [Version matrix](#environment) | Choose the dependencies for each check. |
| Usage and examples | [Walkthrough](#demo-walkthrough) and [sample review](../results/checkout/FP-104.md) | Follow the recording or inspect the saved ticket and patch side by side. |
| Troubleshooting | [Common problems](#troubleshooting) | Match symptoms to a diagnostic and recovery step. |

## Troubleshooting

| Symptom | Action |
|---|---|
| GitHub shows HTML source | Extract the entire download and open `studio/public/workbench.html` locally. Keep `demo` next to `studio`. |
| Only “Load saved repair” appears | The browser opened a file URL. Start the server and open `http://127.0.0.1:5198/` for live execution. |
| Port is busy or the wrong backend is detected | Stop the previous workbench in its terminal. The default ports are 5198 and 5197. On Unix use `FP_PORT=5298 FP_ENGINE_PORT=5297 pnpm start` to run another copy. Browser tests use the defaults. |
| Checkout does not reach six baseline passes | Check `git --version` and `python3 --version` (Windows uses `python --version`). Run `pnpm build` and `pnpm test:checkout` to isolate the backend. |
| A draft opens the notebook | Refresh or remove each stale pin. A blocked edit requires a fresh successful repair. |
| A saved run expired | Backend job IDs are in memory. Start a fresh repair after a server restart. Download review files before clearing browser data. |
| The browser reports temporary storage | Export important notes and drafts first. Check browser storage permissions and available space. Use a fresh browser profile to test recovery. |
| Chrome cannot launch | Install Google Chrome and run `npm ci --prefix studio --ignore-scripts`. Only the automation suite depends on Chrome. |
| Windows shows `EPERM` on symlinks or `spawn grep ENOENT` | Run the complete engine suite in Ubuntu as described above. The workbench and checkout tests can run directly on Windows. |
| Historical SymPy fails to import `collections.Mapping` | Use Python 3.8.19 in its own virtual environment and install the pinned packages. |
| Archive digest mismatch | Check the pinned revision and download the archive again. The offline replay needs no download. |
