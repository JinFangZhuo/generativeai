# Offline Compaction Analysis of External Trajectories: Step 1 Premise Check Record

2026-11-30. Serves T24 Gate G step 3 (offline compaction analysis); plan `docs/plans/2026-11-30-T24-G-offline-compaction-data.md`. Reads external data only, no model calls, no spending.

## Data and Reproduction

| Data | Version | Use | Size |
|---|---|---|---|
| open-athena SWE-bench Verified compaction ablation, Qwen3.6-35B-A3B, mini-swe-agent 2.1.0 (bash only; tool outputs ≥10k characters keep the first and last 5000 each, see `observation_template` in its mini.yaml) | revision `21991381`, only the two "no summary" groups 131k and 65k | Set #17's compaction parameters (closest task type) | 131k: 499 tasks / 503 trajectories; 65k: 500 tasks / 509 |
| mercor ApexAgentsRecipe TB2.1, `Qwen3p6-35B_untrained_traces` (Terminus 2, keystrokes into tmux) | revision `82235a7a` | Long-horizon supplement: >130k tokens, window overflow, information lost by folding | 89 tasks × 3 runs = 267 trajectories |

```bash
python3 -I scripts/offline-compaction/fetch_data.py            # download and verify by sha256 into eval/.cache/external/
python3 -I scripts/offline-compaction/check_premises.py         # premise statistics for the two open-athena groups (JSON); Verified ids default to swebench_verified_ids.txt in the same directory
python3 -I scripts/offline-compaction/diagnose_anomalies.py     # multiple attempts, api_calls mismatch, negative increments, whether thinking is returned (default 131k group)
python3 -I scripts/offline-compaction/overhead_error.py         # error of splitting tool output tokens with usage
python3 -I scripts/offline-compaction/length_check.py [arm.jsonl] # final context length and step count (default 131k group)
python3 -I scripts/offline-compaction/mercor_index_stats.py     # mercor index: length, compaction count, labels
python3 -I scripts/offline-compaction/mercor_traj_check.py <traj.json>...   # single mercor trajectory: call_log, residual, whether storage is complete
```

## Conclusions (all numbers computed by the scripts above)

**open-athena (mainly the 131k group, with the 65k group for comparison)**

1. **usage coverage 100%**: in the 131k group 36,394/36,394 assistant messages carry `prompt_tokens`/`completion_tokens`/`reasoning_tokens`; 65k group 34,354/34,354.
2. **Splitting tool output tokens with usage has an error of about 15 tokens/step (inferred: p90 − p50)**: on the 5,405 steps with exactly one tool output of ≤80 characters between two requests, "increment − previous completion" p10/p50/p90 = 33/33/46 (`overhead_error.py`; the `tiny_*` fields of `check_premises.py` use the same basis, same n). Estimating by characters (5,617 outputs of 2k–10k characters) gives 2.72–4.43 characters per token (p10–p90), an error of about ±25%, so no recounting with a tokenizer.
3. **Content is complete**: the `content` of untruncated tool outputs is identical to `raw_output` character for character (131k: 35,332/35,332; 65k: 33,355/33,356, 1 mismatch, cause not investigated).
4. **Labels**: each row has `reward` 0/1, and `task_name` is the SWE-bench instance_id (499/499 and 500/500 are in Verified, checked against `scripts/offline-compaction/swebench_verified_ids.txt`, i.e. the 500 ids of `SWE-bench/SWE-bench_Verified` revision `78f471bf`). 131k: 339 successes / 160 failures; 65k: 325 / 175. `exit_status=ContextLimit` 6 times in the 131k group, 88 times in the 65k group; `AgentTimeoutError` 4 times in the 131k group.
5. **Truncation is identifiable**: content contains `"elided_chars"` and `Output too long.`; 131k group 569/35,901 outputs (1.6%), in 312/503 trajectories; 65k group 577/33,933 (1.7%), 342/509 trajectories. The full `raw_output` of truncated outputs is present (all ≥10k characters). Extreme value: one original output in sphinx-9320 has 553,406,482 characters.
6. **Thinking content is returned**: when the tool output is very short, "increment − completion" is constantly about 33, independent of the previous step's thinking of 20 / 437 / 1,117 tokens (n=3,713 / 261 / 7). Bailian discards returned thinking by default, so step 2 must report both "with thinking / without thinking".
7. **All 131 negative increments (0.37%) immediately follow a malformed user message**; inferred to be the Qwen3 chat template keeping only thinking after the last user message (template source not verified). Step 2 handles these steps separately.
8. **Multiple attempts in one row**: 1 task in the 131k group (sklearn-25232, 5 attempts), 3 tasks in the 65k group; which attempt the score corresponds to is unclear, so they are excluded from per-task analysis. 133 trajectories where `api_calls` exceeds assistant messages (total difference 147 in the 131k group): 141 come from malformed calls, the other 6 from the final failed request of 6 `ContextLimit` trajectories (88 in the 65k group are of the latter kind); this does not affect the analysis.
9. **Verified trajectories are not "short"** (131k group, 498 single-attempt): final context with returned thinking removed p50/p90/p95/max = 36,935/72,924/81,218/128,312; model requests p50/p95/max = 66/143/225; 63/498 (12.7%) exceed 65,536, 0 exceed 131,072. The 65k group (497 single-attempt) after removing thinking has p50/p95/max = 37,495/64,046/65,408, i.e. hitting the ceiling of the 65k window (consistent with the 88 `ContextLimit`s).

**mercor (267 trajectories)**

10. **Length**: maximum prompt per trajectory p50/p90/p95/max = 25,124/162,098/195,003/261,793; 69 >65k, 36 >131k, 0 >262,144; `compaction_count` is always 0. `final_score` 1/0/empty (error) = 119/145/3; for 25/89 tasks the 3 results are inconsistent.
11. **Per-request usage is in `usage_metrics.call_log`** (2 sampled: call_log entries = assistant messages, 125/125, 25/25). In the longest one (maximum prompt 261,793), calls 113 and 115–124 (11 in total) have `prompt_tokens=0`, inferred to be failed calls near the window limit.
12. **Thinking is recorded only as tokens, not as text**: stored message characters / maximum prompt = 1.33 (long) and 2.10 (median), while open-athena tool output is about 3.58 characters/token (p50 of item 2); increment ≈ previous completion (including thinking) + tool output. Only visible text can be analyzed.
13. The longest tool output is 7,522 characters, with no truncation marker (2 sampled); whether Terminus 2 truncates is not verified.

## Influencing factors (annotated item by item in the step 2 report)

- open-athena has only one tool, bash, with output truncated at 10k characters; mercor sends keystrokes into a terminal and has no file reading/editing/search tools. Tool type and phase can only be inferred from command text.
- Both datasets return thinking content, while Bailian discards it by default; thinking token counts are available per step and can be subtracted exactly.
- Our window is 262,144 tokens (`config/models.local.json`) and open-athena's maximum is 131,072, so using it overestimates "window overflow" failures.
- One run per task (open-athena) or 3 runs (mercor) cannot replace our own noise floor (T24-S).

## Corrections (appended 2026-11-30)

- **Item 12's "increment ≈ previous completion (including thinking) + tool output" does not hold.** At the time only 2 samples were examined, and the residual of the median-length one was already −70. Recomputed with all 263 mercor trajectories that have model requests, 11,075 pairs of adjacent successful calls: increment − completion − tool output p10/p50/p90 = −932/−76/67; increment − visible output (`user_output_tokens` + `tool_call_input_tokens`) − tool output = 38/88/330. That is, thinking content is basically **not** returned as a whole (the 330 at p90 may be partial retention or a difference in counting basis, not determined). Therefore mercor's context length has only one basis, "as actually sent", and "without thinking" neither needs nor allows per-step subtraction. Found by: step 2 Task 3 (`mercor_residuals` in `scripts/offline-compaction/growth.py`), independently recomputed and confirmed by the session's main agent.
- The second half of item 12, "only visible text can be analyzed", still holds (messages do not store the thinking text).
- (Appended 2026-12-01) The residual in the previous item also counted 69 tool messages that were "reply parse failure, framework error only" as tool output; after excluding them n=11,006, p10/p50/p90 = −913/−75/68, "minus visible output" 39/88/331, conclusion unchanged.
