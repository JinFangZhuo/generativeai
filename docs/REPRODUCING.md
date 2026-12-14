# Reproducing the experiments

[Project home](../README.md) · [Review guide](REVIEW.md) · [Executed analysis notebook](../results/analysis.ipynb)

Run commands from the repository root. The checkout demonstration, SymPy check and context simulation answer different questions. Only the archived online grades involve a provider responding to a task during evaluation.

## Context policies

**Question.** On the same request sequence, how much prompt growth and cache cost could we avoid by folding work when a phase closes?

With Python 3.10+ and no installed packages, run

```bash
python scripts/offline-compaction/replay.py
python scripts/offline-compaction/benchmark.py --repeats 3
```

The [replay](../scripts/offline-compaction/replay.py) recomputes every field in [compaction.json](../results/compaction.json). The [benchmark](../scripts/offline-compaction/benchmark.py) compares the original and optimized algorithms on **every individual request size and per-trajectory cost**, then prints timings. Both commands exit unsuccessfully on disagreement. Run [analysis.ipynb](../results/analysis.ipynb) in a Python 3 Jupyter kernel to see the cost chart, sensitivity analysis and confidence intervals.

### Inputs and assumptions

- Source data come from [open-athena, pinned revision](https://huggingface.co/datasets/open-athena/swebench-context-compaction-ablation-2026-10-22/tree/21991381dc1910473789b63b8bbde1353c0491d0/traces/qwen36). The 131k/16k no-summary arm contains Qwen3.6-35B-A3B trajectories produced by mini-swe-agent 2.1.0 on SWE-bench Verified. Retain only single-attempt rows, yielding **498 trajectories and 35,992 requests**.
- Each [compressed input](../results/compaction-input.json.gz) row stores the first prompt length, nonnegative token increments, completion sizes, phase labels and per-trajectory output equality IDs. IDs reset for every trajectory. No raw prompts or tool output are needed for replay.
- [Phase classification](../scripts/offline-compaction/token_breakdown.py) uses recorded commands. Runs shorter than three steps merge into the previous phase. An ended phase costs 150 output tokens to summarize. A repeated output longer than 20 tokens can become a 20-token reference.
- [The simulator](../scripts/offline-compaction/cache_sim.py) uses the common prefix of consecutive requests. Cache hits start at 1,024 tokens and round down to 256-token blocks. Assumed Qwen3.8-flash prices in CNY per million tokens are 0.10 cached, 0.80 uncached and 2.70 output. We convert at 6.66 CNY/USD. These are the report's assumptions, independent of the model that produced the traces.
- Late folding triggers above 65,536 tokens. For comparability the reference trigger estimates one placeholder per folded block, while billing charges one summary per closed phase. All policies keep the original turns and completions fixed.

### Results

| Policy | Total CNY | USD | Mean context | Peak P95 |
|---|---:|---:|---:|---:|
| Append only | 148.04 | 22.23 | 29,748 | 92,679 |
| Deduplicate | 141.71 | 21.28 | 28,267 | 85,119 |
| Fold on close | 79.79 | 11.98 | 10,515 | 41,216 |
| Fold on close and deduplicate | **77.14** | **11.58** | **10,061** | **38,879** |
| Fold late | 133.40 | 20.03 | 25,391 | 65,414 |

Mean context averages requests. Peak P95 takes the 95th percentile of trajectory maxima using sorted index `floor(0.95 × (n−1))`. Most savings come from removing completed work early. Waiting until a threshold is reached leaves earlier requests expensive. With 300-token summaries and a five-step minimum, the combined policy costs USD 15.34 and mean context grows to 17,119 tokens. Retrieval, mistakes from discarded information and any additional agent steps could reduce the projected savings. This experiment measures neither live resolution rate nor provider latency.

### Rebuild from source

Optional. Download the locked 19.6 MB compressed file with curl, install the decompressor in a Python environment and run the same comparison directly from source. Windows PowerShell users can use `curl.exe`.

```bash
python -m pip install zstandard
curl -fL -o athena.jsonl.zst https://huggingface.co/datasets/open-athena/swebench-context-compaction-ablation-2026-10-22/resolve/21991381dc1910473789b63b8bbde1353c0491d0/traces/qwen36/131k-16k-no-summary.jsonl.zst
python scripts/offline-compaction/replay.py --source athena.jsonl.zst
```

The command checks the SHA-256 in [data.lock.json](../scripts/offline-compaction/data.lock.json) before streaming decompression, then compares both the derived features and all metrics. Add `--write-input` only when deliberately rebuilding the compressed fixture. The original [analysis tools](../scripts/offline-compaction/) remain available for individual measures.

### Computational performance

The original simulator rebuilds and scans each growing prefix, taking quadratic time in trajectory length. The streaming implementation tracks the active segment, previously folded count, prefix size and late trigger. Each request now takes constant work after segmentation, with linear output storage. The percentile sort is separate.

A Windows run with Python 3.12 on these same 2,490 trajectory-policy pairs took **2.3431 s vs 0.0587 s** (median of three passes, about 39.9×). The benchmark excludes loading, phase classification and aggregation. Equality is the test criterion. Wall time varies by machine.

## Checkout verification

After the [main installation](../README.md#run-the-workbench), run `pnpm test:checkout`. The test starts a private Console on port 15379, drives two separate repairs through the engine and closes it. Set `FP_TEST_PORT` to override the test port. Each run uses a fresh copy of [buggy-shop](../console/fixtures/buggy-shop).

| Stage | Block price edit | Allow price edit |
|---|---:|---:|
| Existing tests on original | 6/6 | 6/6 |
| Proposed tests plus original suite on original | 6/8 | 6/8 |
| Final working copy | 6/8 | 8/8 |
| Verdict | `not_fixed` | `fixed` |

The bug subtracts the percentage as a currency amount. A $250 cart with a 10% coupon should cost $225 before tax and $243 after 8% tax. One test checks the discount function, the other checks the cart total. [The saved ticket](../results/checkout/captured.json) captures the stale reference before refresh. The [draft](../results/checkout/FP-104.md) and [patch](../results/checkout/FP-104.patch) reflect the verified code. The recorded demo uses an earlier file listing tool. The current runner opens the fixture README first.

## SymPy repair

[Instance sympy__sympy-13877](../studio/public/results.js) uses base `1659712001810f5fc563a443949f8e3bb38af4bd`. A symbolic matrix with entries `i + a*j` has rank at most two, so the determinant must vanish for sizes three and above. The Bareiss routine discarded the result of `cancel(ret)`. [The patch](../studio/public/sympy-13877.patch) returns it.

Use a separate **Python 3.8.19** environment for this historical SymPy version. With Git on PATH and that Python active, run

```bash
python -m venv .venv
source .venv/bin/activate
python -m pip install pytest==7.4.4 mpmath==1.2.1
python scripts/reproduce_sympy.py
```

In PowerShell use `.\.venv\Scripts\Activate.ps1` for activation. The [driver](../scripts/reproduce_sympy.py) downloads and hash-checks the [pinned source archive](https://codeload.github.com/sympy/sympy/tar.gz/1659712001810f5fc563a443949f8e3bb38af4bd). Pass `--archive path/to/sympy.tar.gz` for offline use. It applies the [benchmark tests](../results/sympy/tests.diff) first, runs all 111 named tests and six matrix probes, applies the repair, then repeats in the same temporary tree.

Expected results are [110 passed and one failed](../studio/public/before.txt) followed by [111 passed](../studio/public/after.txt). Only `test_determinant` changes outcome. The size-six input changes from an invalid NaN comparison to zero. Codex supplied the repair. ForgePilot recorded a [scripted tool replay](../studio/public/engine.json). The evidence here is local pytest verification. No official SWE-bench Docker grade is claimed for this case.

## Online study

The submitted report gives these Qwen3.8-flash aggregates. Thinking was enabled with a 16,384-token budget, temperature 1.0, top-p 0.95, 100 tool calls and a 1,800-second limit per task.

| Set | Runs resolved | 95% Wilson interval | Total cost |
|---|---:|---:|---:|
| [Development](../eval/tasksets/dev-v1.json) | 24/30 (80.0%) | 62.7–90.5% | USD 1.23 |
| [Two repeats of 11 tasks](../eval/tasksets/dev-noise11-v1.json) | 13/22 (59.1%) | 38.7–76.7% | USD 1.17 |

The 11 tasks overlap the development set. The baseline resolved 8 of those 11. Across the three pairwise comparisons there were 1, 2 and 1 disagreements out of 11 each (4/33). These comparisons share observations. The [notebook](../results/analysis.ipynb) verifies the arithmetic using reported counts. The complete 52 raw run records and exact online configuration are unavailable here, so these aggregates cannot be independently regenerated from this snapshot.

[Four archived Qwen3.6 grades](../eval/traces/README.md) cover two Astropy issues. Three are repetitions of the same smoke case. `pnpm verify:results` checks each record against its grade. The [frozen Qwen3.6 config](../eval/configs/frozen-baseline-v1.yaml) belongs to an older tool contract. Keep that control unchanged. A new online study would need a separately versioned, compatible configuration, Docker images, the pinned dataset and provider access.
