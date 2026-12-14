# SWE-bench Verified · Recorded outcomes

[52 individual runs](runs.csv) · [Machine-readable summary](summary.json) · [Executed notebook](../analysis.ipynb) · [Original release](https://github.com/Jieming-web/pipewright/releases/tag/t24s-data-2026-12-03) · [Verify the archive](../../docs/REPRODUCING.md#online-study)

ForgePilot with Qwen3.8-flash resolved **24 of 30 development tasks**. A second experiment repeated 11 of those tasks twice. The baseline resolved **8 of the same 11**, which is the appropriate comparison for the repeats. Run `python scripts/swebench_results.py` from the repository root to reproduce these statistics offline.

| Metric | Development | Two repeats |
|---|---:|---:|
| Resolved | 24/30 (80.0%) | 13/22 (59.1%) |
| 95% Wilson interval | 62.7–90.5% | 38.7–76.7% |
| Graded but unresolved | 5 | 4 |
| Tool budget exhausted | 1 | 3 |
| Timed out | 0 | 2 |
| Recorded cost | USD 1.23 | USD 1.17 |
| Mean completed tool calls | 49.6 | 55.9 |
| Malformed calls | 15/1,487 (1.0%) | 18/1,229 (1.5%) |
| Peak context, P50 / P95 / max | 37,623 / 86,955 / 126,937 | 44,963 / 89,781 / 136,732 |

## Which outcomes changed?

| Task | Baseline | Repeat 1 | Repeat 2 |
|---|---|---|---|
| `astropy__astropy-13579` | resolved | resolved | resolved |
| `django__django-16899` | resolved | resolved | resolved |
| `matplotlib__matplotlib-24637` | resolved | resolved | resolved |
| `mwaskom__seaborn-3069` | resolved | tool budget | timeout |
| `pallets__flask-5014` | resolved | resolved | resolved |
| `pydata__xarray-6461` | resolved | unresolved | resolved |
| `pylint-dev__pylint-6528` | tool budget | unresolved | tool budget |
| `pytest-dev__pytest-7982` | resolved | resolved | resolved |
| `scikit-learn__scikit-learn-14141` | resolved | resolved | resolved |
| `sphinx-doc__sphinx-9602` | unresolved | tool budget | unresolved |
| `sympy__sympy-21930` | unresolved | timeout | unresolved |

Only Seaborn 3069 and Xarray 6461 switched between resolved and unsuccessful. The two repeats disagreed on 1/11 tasks. The baseline disagreed with repeat 1 on 2/11 and repeat 2 on 1/11. Together that is **4/33 (12.1%)**. The comparisons share observations, so the Wilson intervals are descriptive.

The release flags a cached newer package in the baseline run of `pydata__xarray-6461`. Excluding this task from both groups gives **23/29 (79.3%)** and **12/20 (60.0%)**, with 2/30 paired disagreements.

## Reading the table

- Each CSV row identifies one task, set and repeat. `wall_s` is elapsed time in seconds. `completed_calls` counts `tool.finished` events. Malformed calls failed argument validation or requested an unavailable tool.
- Peak context is the maximum input plus cache reads and writes for a request in that run. For a sorted set of N peaks, the percentile uses zero-based index `floor(p × (N−1))`.
- Reported costs use CNY 0.80 per million uncached input and cache-write tokens, 0.10 for cache reads and 2.70 for output, at 6.66 CNY/USD. Output includes reasoning. The six stopped runs have `usage_complete=0`, so their recorded totals may omit final usage.
