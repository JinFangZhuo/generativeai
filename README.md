# ForgePilot

**Jieming Chen and Fangzhuo Jin** · Generative AI project

ForgePilot takes a bug report through code review, supervised repair and regression testing. A reviewer can inspect the agent's proposed edits, reject a change, and check that a new test actually catches the bug before exporting a patch.

[Watch the English demo (3 min 58 s)](demo/ForgePilot_MyVoice_EN.mp4) · [Transcript](demo/Script_EN.txt) · [Captions](demo/ForgePilot_Slow_EN.srt) · [Review guide](docs/REVIEW.md) · [SWE-bench results](results/swebench/) · [Experiments](docs/REPRODUCING.md) · [Analysis notebook](results/analysis.ipynb)

![The workbench pauses for approval of a new coupon regression test after all six original tests pass.](demo/workbench.png)

## Choose a starting point

| Goal | Start here | What actually runs |
|---|---|---|
| Explore without installing anything | Download and extract the repository, then open [workbench.html](studio/public/workbench.html) locally in Chrome or Edge | Local code review, notes and saved repair evidence. Open FP-100 for the successful case or FP-102 for the blocked edit. |
| Approve a repair yourself | Follow the setup below and create a coupon ticket | The real engine executes scripted model calls in a fresh copy. Python runs the tests. No API key is needed. |
| Inspect a benchmark repair | Open FP-101 or [the SymPy explorer](studio/public/index.html) locally | Explore recorded results for SWE-bench `sympy__sympy-13877`. [Repeat the test run](docs/REPRODUCING.md#sympy-repair) independently. |
| Reproduce the SWE-bench scores | Run `python scripts/swebench_results.py` with Python 3.10+ | Recalculate outcomes, confidence intervals, paired disagreements and token costs from [52 recorded runs](results/swebench/runs.csv). No API key or Docker required. |
| Measure context growth | Run `python scripts/offline-compaction/replay.py` with Python 3.10+ | Compare five policies on 498 trajectories using bundled numeric data and the standard library. |

On GitHub, download the MP4 using **View raw** if the file opens without a player. The workbench's **Watch demo** button plays the same video locally.

## Run the workbench

Install Git, Node.js 24 LTS (minimum 22.19), pnpm 10.34.9 and Python 3. The demo invokes `python3` on Linux and macOS or `python` on Windows. Use Ubuntu or WSL for the full engine suite, which needs Unix process, filesystem and shell tools.

```bash
git clone https://github.com/JinFangZhuo/generativeai.git
cd generativeai
npm install --global pnpm@10.34.9
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

Skip the global install if `pnpm --version` already prints `10.34.9`. Open [the ticket queue](http://127.0.0.1:5198/). The Console starts on port 5197. Keep the terminal open and use Ctrl+C to stop it. On Windows, [Start-ForgePilot.cmd](Start-ForgePilot.cmd) also opens the browser after setup.

### Try a repair

1. Select **New ticket**, choose **Coupon repair**, and create the ticket. A 10% coupon on a $250 cart leaves $240 before tax. It should leave $225. A $100 cart hides the error.
2. Open **Code**, search for `apply_discount` and pin line 10 of `pricing.py`. Add a notebook note about applying the coupon before tax.
3. Select **Start repair**. Inspect the two proposed tests, then approve the write. Review the price calculation separately. **Block** leaves the issue unresolved. **Approve edit** runs verification.
4. In **Tests**, confirm the two new failures on the original and eight passes on the patched copy. Inspect **Changes**, then open **PR draft**. Refresh the stale notebook reference and save the draft.
5. Download the [Markdown draft](results/checkout/FP-104.md) and [patch](results/checkout/FP-104.patch). Export stays local. The workbench never pushes to GitHub.

For a review of your own files, choose **Code review · my files**. Select up to 220 KiB of text, search and pin a line, then load a revised file with the same name. The notebook highlights the change. This mode stores text in the browser and does not execute it.

### Use a model

Open [New agent run](http://127.0.0.1:5198/console#/new) for the optional provider-backed path. Choose a real model, give the absolute path of a local pi `models.json`, and select a provider, model and disposable working directory. Start with `read` and `search` and ask “Where is the coupon applied relative to tax? Cite the file and line.” Review events under **Runs**. See [Console settings](console/README.md) for approval modes and the separate **Fix a bug** flow.

Use only trusted inputs. The local server can execute test commands with your account's privileges. A scratch copy protects the original files but does not isolate the OS. A configured provider receives model inputs and can incur charges. Keep credentials outside the repository.

## Results at a glance

| Check | Observed outcome | Evidence |
|---|---|---|
| Checkout | 6 initial passes, 2 new failures on original, 8 final passes | [Integration test](studio/checkout.test.mjs) |
| SymPy | 110/111 before, 111/111 after. The size-six determinant returns zero. | [Before](studio/public/before.txt) · [After](studio/public/after.txt) |
| Context simulation | Fold plus deduplication reduces simulated cost by 47.9% and P95 peak context by 58.0% | [Five-policy table](results/compaction.json) |
| SWE-bench Verified · Qwen3.8-flash | Recorded baseline **24/30 (80.0%)**. Two repeats on 11 of those tasks resolved 13/22. | [Run comparison and sensitivity check](results/swebench/) · [Source verification](docs/REPRODUCING.md#online-study) |

## Find the code

| Directory | Responsibility |
|---|---|
| [studio](studio/) | Ticket UI, local review, saved cases, browser tests and loopback server |
| [console](console/) | Run orchestration, tool approval and [test verdicts](console/verification.ts) |
| [packages](packages/) | Engine protocol, process client and agent runner |
| [tests](tests/) | Engine unit and integration tests, fixtures and scripted model server |
| [eval](eval/) | Evaluation harness, pinned task sets and four archived Astropy runs |
| [scripts](scripts/) and [results](results/) | Reproduction commands, derived inputs, comparisons and worked examples |
| [docs](docs/) | [Setup and troubleshooting](docs/REVIEW.md), [experimental methods](docs/REPRODUCING.md) and historical engineering notes |

The [review guide](docs/REVIEW.md) maps each assessment criterion to runnable checks. Earlier design documents include planned capabilities. The demonstrated system runs locally and exports review artifacts. Context folding in the online agent remains an experimental direction.
