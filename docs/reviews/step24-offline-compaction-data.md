# Implementation Notes: Moving the Offline Compaction Analysis of External Trajectories into the Repository

Plan: `docs/plans/2026-11-30-T24-G-offline-compaction-data.md` (prerequisite of Gate G step 3). Append-only; the body is not changed.

## Task 1: Data lock file and fetch script (2026-11-30)

Commits: ffee8ce (lock file, `scripts/offline-compaction/fetch_data.py`, tests), 84644d5 (review rework).

### Deviations from the plan

| Deviation | Reason and evidence | Proposed by / confirmed by | Impact |
|---|---|---|---|
| 1. open-athena does not download `MANIFEST-qwen36.json`; the lock file records the sha256 of the two `.zst` directly | The LFS oids (sha256) given by the HF tree API at the pinned revision `21991381` match those listed in MANIFEST (`6548fc1f…766c`, `67b2f550…ba89`), verified by the spec review independently fetching MANIFEST | Proposed by: AI; confirmed by: the author, own words: "Don't download MANIFEST, record the sha256 directly in the lock file: agreed" (2026-11-30) | None |
| 2. The lock file has no `dest` field; the directory is derived from the dataset id (`eval/.cache/external/<id with / replaced by __>`), plus `prefix` and `note` | The directory can be derived uniquely from the id, so one fewer field to keep in sync; `prefix` is used by `--pin` to list files | Proposed by: AI; confirmed by: the author, own words: "Remove the dest field, derive the directory from the dataset id, add prefix/note: agreed" (2026-11-30) | None |
| 3. "List and download mercor, verify by oid, then write sha256", which the plan put under `--list`, is split out as a separate `--pin <id>` | `--list` stays read-only and does not change the lock file | Proposed by: AI; confirmed by: the author, own words: "Split out --pin, keep --list read-only: agreed" (2026-11-30) | None |

### Review and rework

One spec + quality review and one ponytail-review; rework 84644d5:

- Important: if `.zst` decompression is killed midway it leaves a partial `.jsonl` that is then skipped forever (the review measured a 227 MB partial file left by SIGTERM) → decompress to `.part` every time and then rename. Test `test_decompress_replaces_truncated_jsonl` RED→GREEN.
- Minor (adopted): the `git_blob_sha1` test now asserts the `git hash-object` constant `f672ebf0…4685`; the paths in `pin()` come from the external tree API, so this is factored into `verify_tree_file`, which checks that paths do not leave the cache directory and checks oid/size (`test_verify_tree_file_rejects_oid_mismatch_and_paths_outside_dest` RED→GREEN); the unused LFS branch and the duplicate `.part` flow in `pin()` removed; a misspelled id for `--only`/`--pin` now exits with an error; one redundant assertion deleted.

### Verification

- `eval/.venv/bin/python -m pytest eval/tests/test_offline_compaction_fetch.py -q` → 6 passed.
- `python3 -I scripts/offline-compaction/fetch_data.py --list` → open-athena 2 files 37.5 MB (largest 19.6 MB); mercor 268 files 82.9 MB (largest 6.7 MB).
- `--pin mercor/…`: oids of all 268 files pass; re-running `--pin` with the post-rework code gives 0 lines of difference in the lock file.
- `fetch_data.py`: sha256 of both datasets all pass; not re-downloaded when already present (second run 2.4 seconds, including re-decompression); after decompression `131k-16k-no-summary.jsonl` is 1,297,921,491 bytes, the same as in the earlier temporary directory.
- Not run: pagination (mercor returns everything in one page, no `Link` header), `--pin` on LFS files (branch deleted; would fail on oid mismatch if encountered).

### Incidental change: existing Python tests marked xfail

The full `pytest eval/tests` has 12 existing failures (11 in `test_run_task.py`, 1 in `test_report.py::test_end_to_end_smoke_with_fake_model`), all for the same reason: `eval/configs/qwen3.6.yaml:21` still has pi tool names, and the post-T24 runner reports `--tools must be a comma-separated list of tools (read, edit, write, bash, search)`, i.e. T24 plan pending item #13. At the author's request ("First mark them with pytest.mark.xfail, with the reason stating the corresponding T24 pending item #13, strict=True…… keep the other tests all green, don't wait for T24-S", 2026-11-30), `XFAIL_T24_13` (strict) is defined in `eval/tests/conftest.py` and applied to these 11 functions. Verification: `pytest eval/tests -q` → 251 passed, 12 xfailed. After T24-S fixes #13 these cases will XPASS and error, at which point the markers are removed.

## Task 2: Moving the premise check scripts into the repository (2026-11-30)

Executed in worktree `.claude/worktrees/step-24-offline` on branch `step-24-offline` (cut from b8fae65 of `step-24-core`). Commits: 5f52307 (move-in) and the review rework (see below).

### Deviations from the plan

| Deviation | Reason and evidence | Proposed by / confirmed by | Impact |
|---|---|---|---|
| 1. Not committed on `step-24-core`; done in a separate worktree and branch `step-24-offline` instead | Another session is doing T24-5 on the same branch in the main directory | Proposed by: the author; confirmed by: the author, own words: "Please use a separate worktree and branch for this…… all later Task 2 changes, tests and commits happen in this worktree" (2026-11-30) | Merge method to be decided |
| 2. The worktree's data uses per-file symlinks pointing to the main directory's verified cache (270), not re-downloaded | First tried the author's first option, re-downloading inside the worktree: the open-athena 131k file was truncated three times (HTTP 200, cut off at 10,485,760 / 6,988,868 bytes, caught and deleted by the sha256 check); switched to the second option. Per-file rather than whole-directory links: `fetch_data.py` verifies sha256 through the symlinks (270/270 pass), and the decompressed `.jsonl` and `.part` are both written inside the worktree (different inodes, main directory file mtimes unchanged) | Proposed by: the author, giving two options; chosen by: AI; the author's own words: "Re-fetch…… or use symlinks pointing to the main directory's cache, pick one of the two, and say which you picked" (2026-11-30) | If the main directory's cache is deleted, the worktree needs to re-run `fetch_data.py` |
| 3. The Verified id list is committed as a file (`scripts/offline-compaction/swebench_verified_ids.txt`, 500 ids, from `SWE-bench/SWE-bench_Verified` revision 78f471bf), as the default for `--verified-ids`; no parquet dependency introduced into the repository | Spec review Important: the list used before was in a git-ignored directory, so "499/499 in Verified" could not be reproduced from the repository alone; all 30 dev-v1 ids are in the list | Proposed by: AI (review comment); confirmed by: pending the author's confirmation | None |
| 4. `check_premises.py` counts only the two "no summary" groups B uses (originally four groups) | The summary groups are outside B's scope (the division of the two datasets agreed by the author on 2026-11-30) | Proposed by: AI; confirmed by: pending the author's confirmation | None |
| 5. `length_check.py` changed into an importable `lengths(path) -> dict` (the plan's Interfaces listed only `arm_stats` and `check`), and fixed "retained thinking" taking the wrong user message: originally it took the last user message of the whole trajectory, now the last user message before the last assistant | Spec review Minor, raised to Important by impact: in the 65k group 7 trajectories have user messages after the last assistant, of which scikit-learn-25102 subtracted 312 too few thinking tokens; the 131k group is unaffected (re-run numbers unchanged) | Proposed by: AI (review comment); confirmed by: pending the author's confirmation | 65k group length statistics |
| 6. The `tiny_*` fields of `check_premises.py` changed to the same basis as `overhead_error.py` (exactly one tool output of ≤80 characters between two requests), with key names unchanged; quantile computation unified as `int(p*(n-1))` | ponytail and spec review: the original basis mixed in (tool, user) and multi-tool steps, giving n=5,418, inconsistent with the 5,405 cited by the record; after the change n=5,405 | Proposed by: AI (review comment); confirmed by: pending the author's confirmation | `tiny_*` values (the record does not cite the old values) |
| 7. `mercor_traj_check.check()` adds `residual_n`; `hidden_*` excludes failed calls with `prompt_tokens=0` | Spec review: failed calls give negative hidden values; `residual_n` makes "failed calls in the middle are skipped" testable | Proposed by: AI (review comment); confirmed by: pending the author's confirmation | Longest trajectory hidden total 107,035 → 107,134 (not cited by the record) |

### Review and rework

One spec + quality review (recomputed the 20-odd numbers in the record item by item, all consistent) and one ponytail-review (verdict Ship). Rework:

- Tests: new `test_truncation_needs_both_markers`, `test_tiny_tool_residual_uses_single_tool_steps_only`, `test_length_skips_multi_attempt_and_uses_user_before_last_assistant`; changed `test_zero_prompt_calls_are_skipped` (failed call placed in the middle, asserting `residual_n` and the hidden total); new sample `oa_length.jsonl`. RED first (2 failures), then GREEN.
- Mutation checks (`PYTHONDONTWRITEBYTECODE=1`, changing only one place each time and restoring after running): truncation double marker changed to `or`, skipping failed calls looking only at the later one, hidden not excluding failed calls, loosening the `tiny_*` filter, reverting the user selection to the old way, not excluding multi-attempt rows: 6/6 caught by tests. The first check had 3 not caught: 2 were sample problems (`"elided_chars"` was JSON-escaped and not matched; with two residual values the quantiles took the same number), fixed; 1 was a false negative caused by the bytecode cache.
- Record file: added 65k group 33,355/33,356; rewrote the "api_calls difference" item (141 format errors + the final failed request of 6 ContextLimit trajectories); "about 15 tokens/step" marked as inferred; "keep the first and last 5000 each" given its source; "normally about 3.5" changed to cite item 2's 3.58; added 65k group lengths.
- Not adopted (Minor, recorded here): on empty input the quantiles and `max()` of `overhead_error`/`length_check` raise (an error rather than silently wrong); the synthetic sample `oa_tiny` ends with role=user while real data ends with `exit` (does not affect assertions); the two keys `truncated_*_chars_total` are not cited by the record; the cause of the one mismatch between content and raw_output in the 65k group was not investigated.

### Verification

- `PYTHONDONTWRITEBYTECODE=1 eval/.venv/bin/python -m pytest eval/tests/test_offline_compaction_premises.py eval/tests/test_offline_compaction_fetch.py -q -p no:cacheprovider` → 14 passed (interpreter from the main directory's `eval/.venv`).
- Re-running the 6 scripts on real data: all 131k group numbers match step 1; the output of `overhead_error`, `diagnose_anomalies`, `mercor_index_stats` is identical character for character to before the rework; `check_premises` with the default id list reproduces 499/499, 500/500.
- Not run: full `pytest eval/tests` (the worktree has no venv of its own, and the main directory venv's `forgepilot_eval` points to the main directory's code, so running the full suite in the worktree would test the main directory's code, and the result would say nothing about this branch).

### Author confirmation (appended 2026-11-30)

The author confirmed all of deviations 3–7 in the table above, own words: "All 7 deviations confirmed: ③ the Verified id list goes into the repository as the default: agreed ④ check_premises counts only the two no-compaction groups: agreed ⑤ length_check made an importable function with the wrong user message selection fixed: agreed ⑥ residual basis unified, key names unchanged: agreed, but please add a comparison table to the implementation notes…… ⑦ mercor_traj_check adds residual_n, hidden statistics exclude failed calls: agreed".

**Old value → new value comparison for deviation 6** (numbers taken from the output of three runs: the scratchpad's `premises.json` before the move, the re-run at commit 5f52307, and the re-run after the rework; `overhead_error.py` computes only the 131k group and its basis is unchanged):

| Group | Field | Old value: `check_premises.py` (same before the move and at 5f52307) | `overhead_error.py` (unchanged) | New value: `check_premises.py` (after the rework) |
|---|---|---|---|---|
| 131k | Very short tool steps `tiny_tool_steps` | 5,418 | 5,405 | 5,405 |
| 131k | `tiny_inc_minus_completion_median` | 33 | p50 = 33 | 33 |
| 131k | `…_wo_reasoning_median` / p10–p90 | 66 / [46, 214] | — | 66 / [46, 214] |
| 65k | `tiny_tool_steps` | 4,858 | — | 4,831 |
| 65k | `tiny_inc_minus_completion_median` | 33 | — | 33 |
| 65k | `…_wo_reasoning_median` / p10–p90 | 66 / [46, 202] | — | 67 / [47, 203] |

The extra 13 steps (131k) and 27 steps (65k) under the old basis are steps with more than one message between two requests (e.g. (tool, malformed user) or several tool messages).

**Places citing the old values**: `grep -rn -E "5,?418|4,?858"` over the main directory's `docs/`, this worktree's `docs/` and `eval/cards/` finds only deviation 6 in the table above in this file (used to explain the change). Item 2 of the record file `external-trajectories-premises.md` and plan Task 2 Step 3 cite `overhead_error.py`'s n=5,405, consistent with the new value, so no correction is needed.

### Correction and full verification in the worktree (appended 2026-11-30)

- **Correction**: the Task 2 "Verification" section above says "the main directory venv's `forgepilot_eval` points to the main directory's code, so running the full suite in the worktree would test the main directory's code": this is wrong. The main directory venv does not have `forgepilot_eval` installed (`import forgepilot_eval` gives `ModuleNotFoundError`); the tests import by rootdir via `[tool.pytest.ini_options] pythonpath = ["."]` in `eval/pyproject.toml`, so whichever working tree pytest runs in is the code being tested.
- **Separate environment in the worktree** (at the author's request, 2026-11-30: "Create a separate venv in the worktree…… run the full pytest eval/tests once"; after the first result did not match, the author chose: "Choose 1, use per-file symlinks for the download cache, and start step 2 after running the full suite"): `/usr/local/bin/python3.13 -m venv eval/.venv && eval/.venv/bin/pip install -r eval/requirements.txt` (the same installation method as written at the top of requirements.txt; the project itself is not installed in editable mode, and pyproject has no build-system, so it was not done); `pnpm install --frozen-lockfile`; the 3 runtime bundle dependencies under `eval/.cache/downloads/` are symlinked file by file to the main directory's cache (the build script still verifies sha256 for existing files).
- **First full run** (before Node dependencies were installed): 221 passed, 7 failed, 31 errors, 12 xfailed: the 31 errors are `pnpm -r build` failing at line 81 of `build-eval-bundle.sh`, and the 7 failures are `test_engine_client.py` not finding `packages/engine-client/dist/stdio-bridge.js`; all due to missing environment pieces.
- **Second full run** (after filling them in): `eval/.venv/bin/python -m pytest eval/tests -q -p no:cacheprovider` → **259 passed, 12 xfailed, 1 warning**; the same process prints that `forgepilot_eval` comes from `…/step-24-offline/eval/forgepilot_eval/__init__.py`. 259 = the main directory's 251 (already including Task 1's 6 download tests) + 8 new in Task 2. The warning comes from an unhandled exception during teardown of the xfail-marked `test_end_to_end_smoke_with_fake_model`.
