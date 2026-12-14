# Implementation Notes: Offline Compaction Analysis of External Trajectories (Step 2)

Plan: `docs/plans/2026-11-30-T24-G-offline-compaction-analysis.md`. Executed in worktree `.claude/worktrees/step-24-offline` on branch `step-24-offline`; each small task is implemented by a new sub-agent and reviewed by the main session. Append-only; the body is not changed.

## Task 3: Context growth and single output length (2026-11-30)

Commits: 2941a18 (implementation), c014a6b (correction of step 1 record item 12), 770d508 (review rework).

### Deviations from the plan (pending the author's confirmation)

| Deviation | Reason and evidence | Proposed by / confirmed by | Impact |
|---|---|---|---|
| 1. New `mercor_series(traj)` (the plan's interface has only `step_series(messages)`) | mercor's token usage is in `call_log`, not in the messages; both output the same set of fields | Proposed by: AI; confirmed by: pending the author's confirmation | None |
| 2. Basis for per-step tool tokens: open-athena = next prompt − this prompt − this completion, **including** the message wrapper of about 33 tokens (the wrapper also occupies context); mercor uses `tool_call_output_tokens` from `call_log` directly (inferred to exclude the wrapper). shown characters: open-athena strips the JSON wrapper; mercor includes the terminal prefix | The fields available in the two datasets differ; report section 1 states that 1,455 vs 2,008 mixes bases | Proposed by: AI; confirmed by: pending the author's confirmation | Tool output tokens of the two datasets are not directly comparable |
| 3. mercor does not report "without thinking" (recorded as None), only "as actually sent", violating the plan's Global Constraints "report both" | All 263 trajectories, 11,075 pairs of adjacent calls: increment − completion − tool output p10/p50/p90 = −932/−76/67; thinking is basically not returned as a whole, so it can be neither subtracted nor needs to be (correction at the end of the step 1 record, independently recomputed and confirmed by the main session) | Proposed by: AI; confirmed by: pending the author's confirmation | mercor's lengths should be compared with open-athena's "without thinking" column |
| 4. The last step of each trajectory and steps after a format error are not counted in per-step tool tokens (131k 145 steps, 65k 266 steps); mercor's 448 failed calls are not counted in tokens but counted in steps, and 4 files without model requests are excluded (n=263) | The last step has no next prompt to take a difference with; the increment after a format error includes thinking being cleared and is not tool output | Proposed by: AI; confirmed by: pending the author's confirmation | p99/max slightly low: misses the output that overflows the window (65k 88 trajectories; mercor 223 successful last calls, `tool_call_output_tokens` max 3,495) |
| 5. shown characters count `exception_info` when `output` is empty (94 30-second timeouts in each group); those with nonempty `output` that also carry `exception_info` (131k 18, 65k 9) still count only `output` | The model can see the timeout error text | Proposed by: review; confirmed by: pending the author's confirmation | 131k shown p50/p95 478→479, 4,424→4,427 |

### Pending author decisions

- After mercor's successful calls, 953 tool messages are actually the framework's parse errors ("Previous response had parsing errors"), currently counted in mercor's tool output shown and tokens. Exclude or keep? The report notes "impact not assessed".

### Review and rework

One spec + quality review (recomputed 20-odd numbers, all consistent; compared trajectory by trajectory with `length_check.lengths()`, 498/498 and 497/497 equal) and one ponytail-review (Ship). Rework 770d508: mercor relabeled "as actually sent (thinking basically not returned)" and placed beside the "without thinking" column (Important); `peak_prompt_no_reasoning_over` is None when there is no data (ponytail); truncation counted by marker (65k 565→564); timeout output counts `exception_info` characters; the report adds the impact of not counting the last step, the difference in wrapper basis between the two datasets, the measured counts of peak ≠ final (without thinking 7/5, with thinking 116/108), that completion and thinking are independent quantiles, and the evidence for mercor's limit of about 8k characters (shown exactly 8,065 207 times, 8,064 42 times; Terminus source not checked). The 3 new tests were RED first (`3 failed, 8 passed`), then GREEN.

### Verification

- `eval/.venv/bin/python -m pytest eval/tests -q -p no:cacheprovider -k offline_compaction` → 25 passed, 257 deselected (re-run by the main session with the same result).
- The numbers in report section 1 match the post-rework `growth.py` output item by item (checked by the sub-agent; the main session spot-checked 564 and the mercor labeling).

### Author confirmation (appended 2026-12-01)

- Deviations 1–5: author 2026-12-01: "All five deviations confirmed, exclude the 953, start Task 4 after pushing". Read the "confirmed by" column in the table above as the author (2026-12-01).
- The 953: when executing the author's "exclude", measurement found 953 = 69 starting with "Previous response had parsing errors" (reply parse failure, command not executed) + 884 starting with "Previous response had warnings" (all 884 followed by real terminal output). The "pending author decision" item above describing both kinds as parse errors was a description error (found by: the session's main agent). Following the author's reason, "not content actually returned by the tool", only the 69 are excluded and the 884 are kept, **pending the author's confirmation**. Another 443 parse errors come after failed calls and were never counted.
- mercor after exclusion: tool output n 11,117 → 11,048, token p50/p95/p99 349/2,008/3,379 → 352/2,020/3,383, shown p50/p95 1,082/5,640 → 1,095/5,662; residual n 11,075 → 11,006, p10/p50/p90 −932/−76/67 → −913/−75/68, "minus visible output" 38/88/330 → 39/88/331. Report section 1 has been synchronized. The new test `test_mercor_parse_error_after_ok_call_is_not_tool_output` was RED first (`1 failed, 25 passed`), then GREEN (`26 passed`).
- Task 7 adds a frozen small sample: author 2026-12-01: "Agree to freeze a small sample, continue". Plan Task 7 has been changed.

## Task 4: Where tokens go, and phases (2026-12-01)

Commits: 798a83a (implementation), aea989e (review rework). Script `scripts/offline-compaction/token_breakdown.py`, report section 2.

### Deviations from the plan (pending the author's confirmation)

| Deviation | Reason and evidence | Proposed by / confirmed by | Impact |
|---|---|---|---|
| 1. Compound commands are classified by the last program actually executed, skipping `cd`/`export`/`source`/`echo`/`rm`/`mkdir`/`touch` prefixes and filters at the end of pipes (`head`/`tail`/`wc`/`sort`/`uniq`, and `grep` when used as a filter); the right side of `\|\|` is treated as a fallback | Plan Review Focus 1 only says "by the last one", and `pytest x \| tail` taken literally would be classified as tail | Proposed by: AI (main session ruling + refined by the implementer); confirmed by: pending the author's confirmation | Spot-check misclassification open-athena 2/50 (implementer), 1–3/40 (review) |
| 2. Details set by the implementer: `cat f \| grep x` counts as search; `cp`/`mv` count as edit; a `test_*.py` written into a file and then run counts as run_other; multiple calls in one step are joined with newlines and the last one is taken; `python -m django test` counts as run_test; `apt-cache`/`dpkg` count as inspect_env; `find -exec sed -i` counts as edit | Not covered by the rules; decided by common usage in the data | Proposed by: AI; confirmed by: pending the author's confirmation | Small |
| 3. mercor reports only type, not phase; commands are reconstructed from prompt lines and "> " continuation lines in the terminal echo, and a full 160-character line is joined with the next line | The stored assistant messages have no keystrokes; `command_history` has only first lines and is not aligned by step; TB is not a bug-fixing flow | Proposed by: AI; confirmed by: pending the author's confirmation | Classifiable steps cover 73.6% of tool tokens; spot-check misclassification 7/25; the unclassified part is mainly waiting/polling, so run_other is underestimated |
| 4. `growth.load_oa` gains an `fn` parameter (default `step_series`) | Reuses the multi-attempt exclusion rule | Proposed by: AI; confirmed by: reviewed by the session's main agent | None |

### Pending author decisions (before Task 7 starts)

- **Phase boundaries are not suitable as fold boundaries directly**: the 498 trajectories of the 131k group have 14,981 phase segments in total, segment length p50 = 1 step, switches per trajectory p50 = 26; "modify → localize → verify" occurs 774 times (viewing changes after editing is recorded as localization). Options: fold only at coarse boundaries such as "the first real source change", or merge and smooth short segments in Task 7 (without changing `phase()`).
- **"Fake edits"**: writing `/tmp` scripts, `test_*`/`repro*` reproduction files and `.bak` also count as edit, moving the "reproduce → verify" boundary earlier. Rough filename heuristic estimate: 126/498 trajectories, 532 steps, 177,129 tokens; reproduce 7.8% → about 9.0%, verify 29.2% → about 28.0%.
- Whether to commit the spot-check script (currently in the session's temporary directory; section 2.4 notes it can only be redone by method and seed).

### Review and rework

One spec + quality review (passed after rework: all numbers in report section 2 recomputed consistently; 10 of 11 mutations caught, M11 backslash escaping not caught, case added). Rework aea989e: mercor 160-column wraps joined back (classification of 163 steps with tokens changed), `find -exec sed -i` counts as edit, escaping case, the report adds "fake edits" and "unclassified bias", two inferences annotated. One ponytail-review: Ship, optional trimming of about 5 lines, not adopted (see the ledger's deferred). The count of `find -exec sed -i` in the 131k group differs across three tallies (review 4, implementer 2 steps, main session regex 1), with an impact of ≤ 4 steps, not investigated further.

### Verification

- `PYTHONDONTWRITEBYTECODE=1 eval/.venv/bin/python -m pytest eval/tests -q -p no:cacheprovider -k offline_compaction` → 78 passed, 257 deselected (re-run by the main session).

### Task 4 author confirmation (appended 2026-12-02)

- Deviations 1–4: author 2026-12-02: "Confirmed". Read the "confirmed by" column in the table above as the author (2026-12-02). Plan Task 4 has been checked off.
- Still pending author decisions (not affecting checking off Task 4): whether to keep the 884 "Previous response had warnings" (Task 3 appended record); the "fake edit" rule; whether to commit the spot-check script; Task 7's fold boundaries (the cache simulation `cache_sim.py` temporarily uses "segments shorter than 3 steps merged into the previous one", to be decided before Task 7 starts).
