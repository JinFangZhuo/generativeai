# Gate G Step 3 Prerequisite: Moving the Offline Compaction Analysis of External Trajectories into the Repository Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> Project override rule: after each small task → review → ponytail-review → stop and wait for the author.

**Goal:** Move the 6 read-only analysis scripts already run in a temporary directory, and the way of obtaining the two external datasets, into the repository, so that the numbers of step 1 (premise check) can be reproduced from the repository alone, laying the groundwork for the step 2 analysis.

**Architecture:** Scripts go in `scripts/offline-compaction/` (same level as the existing `scripts/context-replay.py`, `run-anatomy.py`); data is downloaded into the git-ignored `eval/.cache/external/`, verified against the dataset revision and sha256 in a lock file, and does not enter git; tests use small synthetic samples in `eval/tests/` (following `test_score_localization.py`'s approach of loading scripts by path).

**Tech Stack:** Python 3 (standard library, `python3 -I`), `zstd` CLI (/opt/homebrew/bin/zstd), pytest (`eval/.venv`).

**Spec / basis:** `docs/plans/2026-11-28-T24-core-engine.md` Gate G Step 3 (offline compaction analysis); author 2026-11-30: "Agree to use the two datasets; the division of labor is right", "The scripts go into the repository now…… just keep the plan short"; the step 1 check results are in this conversation's report (written as a record file in Task 2 below).

**Not in this plan:** the 7 analyses and report of step 2 (started separately after the author confirms this plan has landed); the two open-athena summary groups (B does not use them).

## Global Constraints

- Read external data only, no model calls, no spending; raw data is not changed, and analysis output is not written into the data directory.
- Data versions pinned: open-athena revision `21991381dc1910473789b63b8bbde1353c0491d0`, taking only `traces/qwen36/131k-16k-no-summary.jsonl.zst` (sha256 `6548fc1f…766c`) and `65k-16k-no-summary.jsonl.zst` (sha256 `67b2f550…ba89`) plus `MANIFEST-qwen36.json`; mercor revision `82235a7ab05e5d903a24ae49edb33b1f46e1c6c5`, taking only `Qwen3p6-35B_untrained_traces/` (268 files, 82.9 MB, largest single file 6.7 MB).
- Before downloading, list the files and report the total size; files failing verification are deleted with an error, leaving no partial files.
- All numbers are computed by scripts, and the output states the number of trajectories.
- Commit as `type(step24): description`, locally on `step-24-core`; do not push.

## Review Focus

1. Download interrupted or replaced: on sha256 mismatch the file must be deleted and the run must fail (Task 1 test).
2. The revision in the lock file rewritten upstream: download by URL with the pinned revision, not `main` (Task 1 test asserts the URL).
3. A call in a trajectory with `prompt_tokens=0` (in mercor, failed calls after overflowing the window): skipped in increment statistics, not treated as the context getting shorter (Task 2 test).
4. Multiple attempts in one row (open-athena has 1–3 tasks): excluded and counted in per-task statistics (Task 2 test).
5. Truncation detection: only content containing both `"elided_chars"` and `Output too long.` counts as truncated (Task 2 test).

---

### Task 1: Data lock file and fetch script

**Files:**
- Create: `scripts/offline-compaction/data.lock.json`, `scripts/offline-compaction/fetch_data.py`, `eval/tests/test_offline_compaction_fetch.py`

**Interfaces:**
- Produces: `data.lock.json` = `{"datasets": [{"id", "revision", "dest", "files": [{"path", "size", "sha256"}]}]}`; `fetch_data.py [--only <id>] [--list]`, with data landing in `eval/.cache/external/<id with / replaced by __>/<path>`, and open-athena's `.zst` additionally decompressed to a `.jsonl` of the same name; `fetch(entry, file, dest, opener) -> Path` (`opener` injectable, with a fake implementation for tests).

- [x] **Step 1: Write failing tests**: `test_mismatched_sha256_deletes_file_and_raises` (fake opener returns content whose sha256 does not match the lock file → raises `ValueError`, target file does not exist); `test_url_uses_pinned_revision` (the request URL contains `/resolve/<revision>/`, not `/main/`); `test_existing_verified_file_is_not_redownloaded` (target already exists with matching sha256 → opener not called).
- [x] **Step 2: Run to confirm failure**: `eval/.venv/bin/python -m pytest eval/tests/test_offline_compaction_fetch.py -q` → FAIL.
- [x] **Step 3: Implement**: write the lock file first: the sha256 of the two open-athena files are taken from its `MANIFEST-qwen36.json`; the 268 mercor files are listed page by page through the HF tree API in `--list` mode and downloaded once, first verified one by one against the git blob `oid` (sha1) given by the tree API, then the sha256 is computed and written (`--list` prints the file count and total size; the author asked to "compute the total size before downloading"). Downloads are written under a temporary name and renamed only after verification passes.
- [x] **Step 4: Run to confirm passing**; actually download both datasets, printing for each the file count, total size and "all verified".
- [x] **Step 5: Commit** `chore(step24): external trajectory data lock file and fetch script`.

**Execution record (2026-11-30)**: commits ffee8ce, 84644d5 (review rework); `pytest eval/tests/test_offline_compaction_fetch.py` → 6 passed; both datasets downloaded and all sha256 verified. The 3 deviations and the incidental xfail change are in `docs/reviews/step24-offline-compaction-data.md`, confirmed by the author. The author agreed to check it off (2026-11-30: "All three deviations from the plan are confirmed; you can write them into the implementation notes and check off Task 1").

### Task 2: Move in the 6 premise check scripts and record the step 1 results

**Files:**
- Create: `scripts/offline-compaction/{check_premises.py, diagnose_anomalies.py, overhead_error.py, length_check.py, mercor_index_stats.py, mercor_traj_check.py}` (moved in from the scratchpad, reading `eval/.cache/external/` by default), `eval/tests/test_offline_compaction_premises.py`, `eval/tests/fixtures/offline-compaction/{oa_tiny.jsonl, mercor_tiny.json}`, `docs/plans/2026-11-29-T24-analysis/external-trajectories-premises.md`

**Interfaces:**
- Consumes: Task 1's data paths.
- Produces: `check_premises.arm_stats(path) -> dict` (same key names as the existing `premises.json`); `mercor_traj_check.check(traj: dict) -> dict` (`calls`, `assistant_msgs`, `zero_prompt_calls`, `max_prompt`, `chars_per_token`, `residual_p50`).

- [x] **Step 1: Write failing tests** (synthetic samples: open-athena 2 tasks, 1 with one truncated output and one malformed user message, 1 with 2 attempts; mercor 1 trajectory whose 3rd call has `prompt_tokens=0`): `test_usage_coverage_and_truncation_counts` (`assistant_with_usage == assistant_msgs`, `tool_truncated == 1`); `test_multi_attempt_rows_are_counted`; `test_negative_increment_after_format_error` (`negative_increments == 1`); `test_zero_prompt_calls_are_skipped` (`zero_prompt_calls == [2]`, the residual excludes that step).
- [x] **Step 2: Run to confirm failure** → FAIL.
- [x] **Step 3: Move in and turn into importable functions** (keeping the existing CLI and output format); write the record file: commands, data revisions, key numbers (usage coverage 36,394/36,394; residual p10/p50/p90 = 33/33/46, n=5,405; truncation 569/35,901; Verified final context without thinking p50/p95/max = 36,935/81,218/128,312, n=498; mercor maximum prompt p50/p90/p95/max = 25,124/162,098/195,003/261,793, n=267) and "influencing factors".
- [x] **Step 4: Run to confirm passing**: pytest all green; re-run the 6 scripts on real data, with numbers matching the record file (stop and report if they do not match).
- [x] **Step 5: Commit** `chore(step24): move external trajectory premise check scripts into the repository`; stop and wait for the author's confirmation before starting step 2.

**Execution record (2026-11-30)**: executed in worktree `.claude/worktrees/step-24-offline` on branch `step-24-offline` (isolation required by the author); commits 5f52307, 5325c15 (review rework); `pytest eval/tests/test_offline_compaction_premises.py eval/tests/test_offline_compaction_fetch.py` → 14 passed, mutation checks 6/6; re-runs on real data match the record. The 7 deviations are in the Task 2 section of `docs/reviews/step24-offline-compaction-data.md`, confirmed by the author. The author agreed to check it off (2026-11-30: "All 7 deviations confirmed…… write them into the implementation notes, then check off Task 2 in the plan").
