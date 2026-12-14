# T2 Baseline, Noise Floor and Hard-Task Probe: Execution Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> Project override rule: stop after each Task and wait for the author's review; spending money, renting servers and external operations all require a quote first and the author's consent.

> **Status (2026-11-29)**: Task 3 paused by `decisions/020` (author: "Pause everything and wait for the core version"). pi-coding-agent is no longer the comparison group; the products of Task 1 and 2 are kept (the frozen record (only as a record of the pi configuration), the noise floor subset, the hard-task candidates, the localization probe and the scoring script) and will be run after T24-2 with the core version (pi-agent-core + bash only) in one server session; see T24-S in the T24 plan.

**Goal:** On a Hong Kong x86 server, run the dev-v1 baseline and noise floor with T2's frozen code and configuration, and run a "localize only" probe on 20 hard tasks, providing raw trajectories for T24's failure taxonomy.

**Architecture:** No changes to the evaluation framework code. The frozen configuration is written as a record file and guarded against drift by a test; the noise floor uses a subset task set of dev-v1 plus `--repeats 2`; the probe uses a new configuration with read-only tools and a new prompt, the agent does not change files, so it is recorded as `empty_patch` and does not enter grading, and finally a scoring script compares the agent's answer with the gold patch.

**Tech Stack:** Python (`eval/forgepilot_eval`, pytest), SWE-bench Verified (version 78f471b), Bailian qwen3.6-35b-a3b.

**Spec:** `docs/specs/tasks.md` T2 acceptance item 6 and its notes (baseline freeze, quote); T28 notes (2026-11-29, the noise floor serves directly as T28 baseline data). Author agreed on 2026-11-29: hard-task probe step 1, T2 baseline, noise floor on the same machine as the baseline, re-renting the Hong Kong server ("I agree to 1-4"); "Don't change the bench; first do step 1 and pick the tasks".

## Global Constraints

- The baseline and noise floor use only the frozen code and configuration: `eval/configs/frozen-baseline-v1.yaml` (last change to runner and evaluation code 9907ab6, config hash b20c5698…, dev-v1 sha256 e9c3137d…).
- Do not change code under `eval/forgepilot_eval/` (`git diff --stat eval/forgepilot_eval` is empty).
- Before running, report the cumulative estimate for all planned evaluations and its percentage of the total budget (under 100 USD, about 710 yuan at an exchange rate of 7.1); after running, record the actual cost.
- Brakes: after the first 5 baseline tasks, extrapolate the full set from the actual cost, and stop first if it exceeds 2 times the quote; for the probe, stop first if a single task exceeds 2 yuan. Account-level 401/403 are aborted automatically by the framework (design 3.11).
- Long commands on the server always run in tmux; results are pulled back with `rsync -a`, not `scp -r`.

## Review Focus

1. **Probe cut off by the 20-call limit without giving an answer**: such cases are recorded as "unanswered" and must not count as "wrong localization" (Task 2 Step 1 `test_unanswered_when_no_json`).
2. **Inconsistent path spelling**: the agent answers `/testbed/astropy/x.py` or `./astropy/x.py` while the gold is `astropy/x.py`; both must count as hits (Task 2 Step 1 `test_paths_are_normalized`).
3. **Gold patch changes multiple files**: report "hit any" and "hit all" separately (Task 2 Step 1 `test_hit_metrics`).
4. **Some tasks fail the hard-task pre-check**: `build_taskset` uses n = 18 with 20 candidates, tolerating at most 2 failing tasks; beyond that, stop and report, do not relax (Task 3 Step 1).
5. **A repository randomly dropped from the noise floor subset**: this already happened once (django was dropped when sampling 10 tasks); changed to 11 tasks, 1 per repository; a test checks that the subset comes from dev-v1 and that images are inherited unchanged (Task 1).

---

### Task 1: Frozen configuration and noise floor subset (done, awaiting the author's review)

**Files:**
- Create: `eval/configs/frozen-baseline-v1.yaml` (five items: pi 1.5.1, model qwen3.6-35b-a3b, temperature 1.0 / top_p 0.95, task list, tool call limit 100; also records config_hash and the code commit)
- Create: `eval/tasksets/dev-noise11-v1.json` (dev-v1 subset, `stratified_sample(the 30 rows of dev-v1, 11, 20261129)`, 1 task per repository; images and truncation probes inherited unchanged)
- Create: `eval/tests/test_frozen_baseline.py`
- Create: `eval/tasksets/hard-v1-candidates.json`, `scripts/select_hard_candidates.py` (hard-task candidates and their generation script, used by Task 3)

- [x] Generate the subset: the 11 tasks are astropy-13579, django-16899, matplotlib-24637, seaborn-3069, flask-5014, xarray-6461, pylint-6528, pytest-7982, sklearn-14141, sphinx-9602, sympy-21930; difficulty 5/5/1, easier than the full dev-v1 set (10/19/1), noted in the frozen file's note.
- [x] Run `PYTHONPATH=eval eval/.venv/bin/python -m pytest eval/tests/test_frozen_baseline.py -q` → `4 passed`; after deliberately corrupting dev-v1's sha256 → `2 failed`, after restoring → `4 passed`.
- [x] Commit after the author's review: `feat(step02): freeze comparison group configuration and noise floor subset`.

### Task 2: Localization probe configuration, prompt and scoring script

**Files:**
- Create: `eval/prompts/localize-v1.txt`, `eval/configs/qwen3.6-localize.yaml`, `scripts/score_localization.py`, `eval/tests/test_score_localization.py`

**Interfaces:**
- `qwen3.6-localize.yaml`: copied from `qwen3.6.yaml`, changing only `tools: [read, grep, find, ls]` (read-only, no bash, so code cannot be run), `max_tool_calls: 20`, `prompt_file: ../prompts/localize-v1.txt`, `assumed_tokens_per_run: {input: 220000, output: 6000, source: smoke-2026-11-26 per-call mean × 20}`. Its config_hash differs from the frozen configuration and does not affect the baseline.
  - **Deviations from the plan**:

    | Deviation | Proposed by | Reason | Evidence | Confirmed by |
    |---|---|---|---|---|
    | `assumed_tokens_per_run` is actually `280000 / 4400`, sourced from smoke-x86-2026-11-27 (392538 input + 6169 output / 28 calls × 20), not the `220000 / 6000` written in the plan | AI (during implementation) | The x86 smoke has more calls (28 vs 18), so the per-call mean is more stable | Framework estimate 0.55 yuan/task; Mac smoke actual 0.3685 yuan/task | Author 2026-11-29: "Both deviations confirmed, commit it" |
    | Also changed `danger_patterns: []` | Proposed by review (ponytail-review), adopted by AI | Without bash this list is unused, and a copy would have to be kept in sync with T3 later | `policy.py` checks dangerous commands only for bash | Author 2026-11-29: "Both deviations confirmed, commit it" |
- `localize-v1.txt` (verbatim):
  ```
  You are investigating a bug report for the repository in the current working directory.
  Do NOT modify any files. You have at most 20 tool calls.

  <issue>
  {problem_statement}
  </issue>

  Find where the bug should be fixed. When you are done, reply with ONLY a JSON object on the last line:
  {"files": ["path/relative/to/repo.py"], "functions": ["function_or_Class.method"], "confidence": "high|medium|low"}
  ```
- `score_localization.py`:
  - `gold_files(patch: str) -> list[str]`: take the paths from `diff --git a/<p> b/`
  - `gold_functions(patch: str) -> set[str]`: take `def <name>` / `class <name>` from the hunk header `@@ … @@ <context>` (approximation: the hunk header gives only the enclosing definition, noted in the report)
  - `parse_answer(text: str) -> dict | None`: take the last line that parses as a JSON object containing the `files` key; `None` if none
  - `normalize(path: str) -> str`: strip a leading `/testbed/` or `./`
  - `score(answer: dict | None, patch: str) -> dict`: `answered`, `file_any`, `file_all`, `func_any`
  - Command line: `python scripts/score_localization.py --run <out directory> --taskset <json>`: for each task, read the text of the last `message.completed` in `<out>/rep-1/<iid>/<last attempt>/events.jsonl` and the tool call count and usage from `record.json`; the gold patch is taken from the dataset's `patch` field; output one line per task plus a summary (answer rate, file hit any / all, function hit, average call count and cost)

- [x] **Step 1: Write failing tests**: `test_gold_files_from_patch` (a patch with two files → two paths, order preserved); `test_gold_functions_from_hunk_headers` (`@@ -10,3 +10,4 @@ def foo(x):` → `{"foo"}`, `class Bar:` → `{"Bar"}`); `test_parse_answer_last_json_line` (explanatory text before, JSON on the last line); `test_unanswered_when_no_json` (→ `answered: False`, all others False); `test_paths_are_normalized` (`/testbed/a/b.py` and `./a/b.py` both hit gold `a/b.py`); `test_hit_metrics` (gold has two files, the answer contains only one → `file_any True`, `file_all False`).
- [x] **Step 2: Run to confirm failure**: `PYTHONPATH=eval eval/.venv/bin/python -m pytest eval/tests/test_score_localization.py -q` → module does not exist. — 2026-11-29: collection error (FileNotFoundError: scripts/score_localization.py). The main workspace has no venv yet, so the step-02-eval workspace's venv (Python 3.13.1) was used.
- [x] **Step 3: Implement** the functions and command line above (standard library and `datasets` only).
- [x] **Step 4: Run to confirm passing** → all passed; full `pytest eval/tests` passes; `git diff --stat eval/forgepilot_eval` is empty. — 2026-11-29: `6 passed`; full run `254 passed in 398.60s` (244 existing + 4 frozen + 6 scoring), 1 PytestUnraisableExceptionWarning (the swebench background thread warning already recorded in T2, intermittent); `git diff --stat eval/forgepilot_eval` has no output. Tried the command line on the existing smoke-x86-2026-11-27 (a full repair run): answered False, as expected.
- [x] **Step 5: Mac smoke (after the author's consent, about 0.5–1 yuan)**: run the probe configuration once with smoke-v1 (astropy-12907), confirming that the agent only reads, the last line has JSON, and the scoring script can read the result. — 2026-11-29: `forgepilot_eval run --config eval/configs/qwen3.6-localize.yaml --taskset eval/tasksets/smoke-v1.json --out eval/runs/smoke-localize-2026-11-29 --env-file .env --yes` (runtime bundle VERSION 1bf508b-dirty, because the workspace had uncommitted files): estimated 0.55 yuan, **actual 0.3685 yuan**; `empty_patch` (patch.diff 0 bytes, did not enter grading); 16 calls counted toward the limit (ls, find, read×7, grep×6 …), last line `{"files": ["astropy/modeling/separable.py"], "functions": ["_cstack"], "confidence": "high"}`, scoring: answered, all files hit, function hit; check-secrets ok. **Observation**: the tool name of the 17th `tool.started` in the events is `files`: the model sent the answer JSON as a tool call once (a nonexistent tool, and only then answered normally); this is the first candidate type for Gate G's failure taxonomy ("tool call format confusion"), recorded for now, without changing the prompt.
- [x] **Review and rework 1/3** (2026-11-29; spec + quality review sonnet: Needs fixes; ponytail-review sonnet: 2 Must / 5 Should). Changed:
  - Scoring parses the answer only when `failure_type == empty_patch`; truncation, timeout etc. are all "unanswered"; missing records, missing or corrupt files are recorded as `no_record` and counted in the denominator (`score_run`, test `test_score_run_rules`, including no false match on an iid prefix).
  - `parse_answer` now searches from the end for the last JSON object containing a `files` list, handling multiple lines, code blocks and prefix text (`test_parse_answer_multiline_and_prefixed`).
  - Function comparison is per segment of the dotted name: `Class.method` matches a gold whose hunk header gives only the class name; when `functions` is a string it is treated as one name (`test_method_answer_matches_class_level_gold`).
  - The summary adds average call count and cost (computed as 0.3685 yuan on the smoke, consistent with the framework record); each task also lists the `tool.started` count (calls with unknown tool names do not count toward the limit).
  - `select_hard_candidates.py` writes the committed wrapper structure directly, and a re-run is byte-identical to `eval/tasksets/hard-v1-candidates.json` (`cmp` passes).
  - Probe configuration `danger_patterns: []` (unused without bash); noted that 20 calls must match the prompt. Frozen file comments corrected: the pi version is checked only in the root package.json, `code_commit` and `repeats` are only recorded and not checked, and changing `qwen3.6.yaml` or `swe-v1.txt` making the test fail is intentional.
  - Result: `test_score_localization.py` 9 passed (3 new ones failed first, then passed), `test_frozen_baseline.py` 4 passed.
  - **Not adopted**: ① delete `test_noise_subset_is_drawn_from_dev_v1`: if someone regenerated both task sets and changed both hashes in the frozen file at the same time, only it would detect that the subset does not come from dev-v1; ② add engine-runner's pi version to the test: T24 will delete this dependency, and adding it would cause a false alarm; ③ copy the frozen configuration as `frozen-*` and then hash it: with the current approach a change makes the test fail, reminding to create v2, while a copy would add one more file to keep in sync; ④ delete the `confidence` field: kept for after-the-fact analysis of "confidence vs. hit rate".
- [x] **Step 6: Commit** `feat(step02): configuration, prompt and scoring script for the hard-task localization probe`; append a line to the T2 notes in tasks.md, "hard-task probe (agreed by the author on 2026-11-29)", with a link to this plan.

### Task 3: One full session on the server (run after the author starts the instance)

- [ ] **Step 1: Environment and hard task set**: the author starts a Hong Kong 8C/16G instance and enters the Docker Hub token; rebuild the environment per the T2-15 section of the T2 implementation notes; transfer the current commit as a git bundle; rebuild the x64 runtime bundle; machine acceptance `pytest eval/tests` and `pnpm test`. In tmux run `build_taskset("hard", 1, <dataset rows of the 20 candidates>, 18, 20261129, bundle-linux-x64, eval/tasksets/hard-v1.json)` (no model cost; the candidates come from `eval/tasksets/hard-v1-candidates.json`, generated by `scripts/select_hard_candidates.py` from the per-task results of SWE-bench/experiments commit 40f164d, re-running gives the same result; rule: the 45 tasks in Verified of 1–4 hours and over 4 hours, excluding 13579, taking those whose resolve rate across the 62 submissions after 2025-08 is between 9% and 75%). If more than 2 tasks fail the pre-check, stop and report.
- [ ] **Step 2: Probe** (run first: cheapest and quickest to yield information): `forgepilot_eval run --config eval/configs/qwen3.6-localize.yaml --taskset eval/tasksets/hard-v1.json --out eval/runs/hard-v1-localize`; afterwards produce the results locally with the scoring script.
- [ ] **Step 3: Baseline**: `--config eval/configs/qwen3.6.yaml --taskset eval/tasksets/dev-v1.json --out eval/runs/dev-v1-qwen-base`; after the first 5 tasks extrapolate from the actual cost, and stop first if it exceeds 2 times the quote.
- [ ] **Step 4: Noise floor**: `--config eval/configs/qwen3.6.yaml --taskset eval/tasksets/dev-noise11-v1.json --repeats 2 --out eval/runs/dev-noise11-qwen`.
- [ ] **Step 5: Wrap-up**: pull back `eval/runs/` with `rsync -a`; record the actual cost and update the cumulative total; the author releases the instance and deletes the Docker Hub token.
- [ ] **Step 6 (not in this quote)**: based on the probe results pick 8 tasks for full repair runs; the selection method and quote are reported separately (per task with a tool call limit of 100, about 10–16 yuan).

## Quote (this server session)

Unit: yuan, low / mid / high. Model unit prices 1.8 / 10.8 yuan per million tokens (checked against the Bailian price page on 2026-11-29); server 1.92 yuan/hour.

| Item | Basis | Low / mid / high |
|---|---|---|
| Hard-task probe 20 tasks × 1 | smoke-2026-11-26 about 0.04 yuan per tool call × at most 20 calls; hard-task files are longer, so 0.5–1 yuan/task | 10 / 15 / 20 |
| dev-v1 baseline 30 × 1 | T2's prediction by difficulty distribution | 11 / 50 / 141 |
| Noise floor 11 × 2 = 22 runs | Baseline unit price × 22/30 | 8 / 37 / 103 |
| Server | Pre-check about 1 hour + probe about 1 hour + baseline 5–10 hours + noise floor 4–8 hours + environment setup about 1 hour | 23 / 30 / 40 |
| **Total** | | **52 / 132 / 304 (7% / 19% / 43% of the budget)** |

Cumulative for all planned evaluations (previous version 120 / 371 / 930 plus the probe; the noise floor's 22 runs differ little from the previous version's 20): about **130 / 385 / 950 yuan, 18% / 54% / 134% of the budget**. The high estimate still exceeds the budget, mainly due to the multi-group runs of T28 and T31; re-quote from the measured unit price after the baseline is run.
