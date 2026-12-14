# Gate G Step 3 Prerequisite (Step 2): Offline Compaction Analysis of External Trajectories Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> Project override rule: after each small task → review → ponytail-review → stop and wait for the author. Everything is done in worktree `.claude/worktrees/step-24-offline` on branch `step-24-offline`, without touching the main directory.

**Goal:** On two sets of external trajectories, answer "how to set the compaction parameters, how large the expected benefit is, and which folding method loses information", give concrete recommendations for #17's compaction parameters and the T28 sample size, and make the "fold information loss check" an offline regression that can be re-run whenever the folding strategy changes later.

**Architecture:** One read-only script per analysis, in `scripts/offline-compaction/`, reading `eval/.cache/external/` by default (obtained by `fetch_data.py`), with JSON output to stdout; pure-function parts are tested with synthetic samples in `eval/tests/fixtures/offline-compaction/`. open-athena uses the 131k no-summary group as the main group and the 65k group for comparison; mercor only covers items that visible text can answer. All numbers are computed by scripts and state the number of trajectories.

**Tech Stack:** Python 3 standard library (`python3 -I`), with the worktree's `eval/.venv` running pytest.

**Spec / basis:** The step 2 requirements pasted by the author on 2026-11-30 (7 items + outputs + caveats); the step 1 record `docs/plans/2026-11-29-T24-analysis/external-trajectories-premises.md`; T24 plan Gate G Step 3, pending item #17.

## Global Constraints

- Read external data only, no model calls, no spending; do not change raw data; analysis output is not written into the data directory.
- Every number states its sample size; both "with thinking / without thinking" are reported (Bailian discards returned thinking); Verified phases and tool types are inferred from bash commands, mercor has only visible text, and the report annotates item by item which factors affect it.
- Multi-attempt rows are excluded; failed calls with `prompt_tokens=0` and negative-increment steps after format errors are handled separately (step 1 record items 7, 8, 11).
- Commit as `type(step24): description`, only locally on `step-24-offline`; pushing requires the author's consent.

## Review Focus

1. The command classification rule misclassifies compound commands (`cd x && python -m pytest ...`, pipes): classify by the last program actually executed, with tests covering `&&`, `|`, `;`.
2. Dedup counting "same content, but re-read after the file was modified" as savable: if the same file was edited/sed -i'd/written before the re-read, it does not count as dedupable.
3. Reference detection after a fold boundary counting common words (`self`, `test`, `error`) as references: count only strings, paths and line numbers of length ≥ 8 that have not appeared earlier outside the folded segment.
4. Failure attribution double-counting "window overflow" and "late degradation": each failed trajectory gets only one category, with rules in priority order.
5. Thinking token subtraction inconsistent with step 1's `length_check.lengths()`: reuse the same rule (keep thinking after the last user message).

---

### Task 3: Context growth and single output length (step 2 items 2, 7)

**Files:** Create `scripts/offline-compaction/growth.py`, `eval/tests/test_offline_compaction_growth.py`.
**Interfaces:** `step_series(traj_messages) -> list[dict]` (per request: `prompt`, `prompt_no_reasoning`, `completion`, `reasoning`, `tool_tokens`, `tool_chars_shown`, `tool_chars_raw`); `summarize(series_list) -> dict` (final context p50/p95/max on both bases, step count distribution, single tool output tokens and characters p50/p95/p99/max, with shown and raw separate).
- [x] Step 1: synthetic sample tests (thinking subtraction consistent with `length_check`; truncated output shown = 10k characters, raw = original length; failed calls and negative-increment steps not counted in tool tokens) → RED.
- [x] Step 2: implement → GREEN; real data: both open-athena groups, 267 mercor trajectories.
- [x] Step 3: a draft section of the report (numbers + sample sizes + influencing factors); commit `feat(step24): context growth and tool output length analysis`.
  - Done (2026-12-01, author confirmed deviations 1–5): `eval/.venv/bin/python -m pytest eval/tests -q -p no:cacheprovider -k offline_compaction` → 26 passed.

### Task 4: Where tokens go, and phases (item 3)

**Files:** Create `scripts/offline-compaction/token_breakdown.py`, tests.
**Interfaces:** `classify(command: str) -> str` (`read_file` / `search` / `run_test` / `edit` / `run_other` / `inspect_env`, compound commands per Review Focus 1); `phase(step_index, commands_so_far) -> str` (`reproduce` / `localize` / `modify` / `verify`, rules written in the script docstring); `breakdown(series, commands) -> dict`.
- [x] Step 1: table-driven tests for `classify` (≥ 20 real command examples, including compound commands), phase rule tests → RED; Step 2: implement, real data; Step 3: a report section and commit. (Implementation and review 798a83a, aea989e; `pytest eval/tests -k offline_compaction` → 78 passed; deviations 1–4 "confirmed" by the author on 2026-12-02, see implementation notes Task 4)

### Task 5: Dedup benefit and lookback frequency (items 4, 5)

**Files:** Create `scripts/offline-compaction/redundancy.py`, tests.
**Interfaces:** `duplicate_outputs(steps) -> dict` (tokens savable by dedup alone); `lookbacks(steps) -> dict` (step counts and interval distribution for re-reading the same file and quoting an earlier error string).
**Basis (2026-12-01 author: "Dedup must be judged by content hash, not by file path (when a file is read again after being edited, its content has already changed); please count on the hash basis")**: duplicate = the content hash of the tool output text seen by the model (shown, head and tail joined when truncated) equals that of some earlier step; savable = tokens of the later copy minus tokens of the reference placeholder (placeholder length written in the script); split by Task 4 type. "Same path, different content" is only a reference count, not counted as savable. Tests design section 3 "replace duplicate tool outputs with references" (ReFold dedup); `lookbacks` is used to estimate how often read_history would be called (ReFold retrieval), reported by lookback distance, for conversion to different fold positions.
- [ ] Step 1: tests covering Review Focus 2 → RED; Step 2: implement, real data; Step 3: a report section and commit.

### Task 6: Upper bound of benefit: how many failures relate to an overlong context (item 1)

**Files:** Create `scripts/offline-compaction/failure_context.py`, tests.
**Interfaces:** `attribute(traj, reward) -> str` (in priority order: `context_limit` (ContextLimit or a mercor failed call) → `timeout` → `late_degradation` (repeated-command ratio or format error rate in the last 1/3 of steps significantly higher than in the first 2/3, threshold written in the docstring) → `other`).
- [ ] Step 1: tests → RED; Step 2: implement, real data; count per category + 5 sampled at random (fixed seed) listing task ID, trajectory path and the basis of the judgment, for the author to check manually; Step 3: a report section and commit; **stop and wait for the author to check the 5**.

### Task 7: Fold information loss check (item 6): a re-runnable offline eval

**Files:** Create `scripts/offline-compaction/fold_loss_eval.py`, `eval/tests/test_offline_compaction_fold_loss.py`, `eval/tests/fixtures/offline-compaction/fold_cases.jsonl`, frozen small sample `scripts/offline-compaction/frozen/fold-loss-sample-v1.jsonl` (2026-12-01 author: "Agree to freeze a small sample").
**Frozen small sample**: with a fixed seed, sample a small batch of trajectories from each of the two datasets (size decided at implementation by what makes the file committable, written into the implementation notes), normalized to one line per step (source, trajectory id, step number, command, visible tool output text, tool_tokens, Task 4's `classify`/`phase` results); `evaluate` reads only this file and its JSON output carries the file's sha256; when comparing two results, refuse to compare if the sha256 differs; if the sampling rule changes, publish v2 rather than changing v1. The repository is public: before committing, check whether the licenses of open-athena and mercor allow redistributing excerpts; if not, commit only the sampling list (trajectory id + step number) and the sha256, and have the script rebuild from the cache.
**What is tested (2026-12-01 author)**: B's phases are inferred from bash and are not the same as the boundaries declared by the agent itself at Spine runtime; Task 7 tests "when folding at these positions, whether the folded-away content will be used later", not Spine itself. How to choose fold boundaries (using phase boundaries directly would cut too finely, see Task 4 implementation notes) is decided by the author before starting.
**Interfaces:** `fold(steps, boundary_rule) -> list[segment]` (fold at the given boundary rule); `references_after(segment, later_steps) -> list[ref]` (error strings, paths, line numbers; Review Focus 3); `evaluate(dataset, boundary_rule) -> dict` (reference rate, typical examples). The CLI accepts a folding strategy name and outputs JSON comparable with the previous result.
- [ ] Step 1: fixed fold_cases (a folded segment's path referenced later / not referenced / common words not counted) → RED; Step 2: implement, real data; Step 3: a report section + how to run it as a regression when the folding strategy changes later; commit.

### Task 8: Report and recommendations

**Files:** Create `docs/plans/2026-11-29-T24-analysis/offline-compaction-report.md`.
- [ ] Summarize Task 3–7 (each conclusion with numbers and sample sizes, and influencing factors); give #17 parameter recommendations (trigger threshold, recent window lower bound ≥ single output p95, dedup rule) and T28 sample size recommendations (marking the parts that need the T24-S noise floor to decide); commit, stop and wait for the author.
