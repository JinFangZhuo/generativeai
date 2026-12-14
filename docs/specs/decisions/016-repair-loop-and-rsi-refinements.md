# 016: Bug repair loop and RSI refinements

- **Status**: Confirmed; partly revised by 018 (RSI proposals go through PRs, not platform approval tickets)
- **Date**: 2026-11-21
- **Related**: proposal.md R14, R15, S13, S15 / design.md 3.4, 3.5, 3.11, 3.13, 3.15, 3.17, 3.18 / tasks.md T1, T2, T6, T7, T9, T18, T19, T21, T23 / supplements 013 (does not supersede it)

> Once confirmed, the body of this record is not modified. To change the decision, write a new record and change this record's status to "Superseded by NNN".

## Background

Loop engineering was originally to be discussed in the second version (2026-11-09). On 2026-11-20 the author brought an article on practice with a production RCA Agent (Loop Engineering + RSI, provided by the author in sections, not public; only the practices in it are cited here). The article's core practices:

- Investigation conclusions, fix taking effect, and method improvement are accepted separately, not sharing a single "done" status;
- Checks that can be decided by rules are left to the controller, and the model is responsible only for proposing hypotheses and choosing checks;
- Fixes advance through a durable state machine, with approval bound to the specific change;
- Improvement decides whether to change Memory or the Harness according to the "first point of failure"; after candidates are frozen they are evaluated on a held-out set, and after release the version actually loaded is read back.

Comparing against ForgePilot revealed two points:

- **The middle-layer loop is a gap**: within a single task, the layer of "pi attempts -> judge -> rerun with feedback -> stop or hand to a human" is absent from the spec. bug_fix only says "modify, test and produce a diff", and whether it is done well depends entirely on the model's own diligence.
- **The RSI (013) skeleton exists but lacks several pieces**: feedback verification, failure-point classification, a held-out set design against score gaming, and run snapshots.

Relationship of the three loops: the inner loop is pi's model <-> tool loop (provided by pi); the middle loop is the repair loop of a single task (this record); the outer loop is RSI (013).

## Constraints

One reviewer; a development set of a few dozen problems; small scale. "Under 100 US dollars" is only an example the author used to illustrate scale, not a budget cap; the budget is still governed by proposal Section 5.

## Alternatives

| Question | Options | Conclusion |
|---|---|---|
| First RSI scenario | bug investigation and repair / ticket understanding and routing / code Q&A / only the middle-layer loop first | **Bug investigation and repair**: tests serve as an objective judge, and failure locations are clear |
| Meta-improvement: the optimizer changes its own attribution, proposal and validation process | Allow (with evaluation and approval, as in the article) / Do not allow | **Do not allow**: the scale is too small to measure the benefit; the risk is real, since once the judging standard changes, a rising score proves nothing |
| Where the middle-layer loop goes | Merge into T6 / separate new task / put into the evaluation framework | **Separate new task T23**: T6 already has 12 acceptance criteria; the evaluation framework contains no agent logic; only a separate task can separately evaluate the difference "with vs without the repair loop" |
| Numbering of T23 | Insert after T6 and renumber later tasks / new number T23 | **T23**: ADRs can only be appended, and existing ADRs reference T7-T21, so renumbering would break references; tasks.md advances by dependency anyway, not by number |
| When to introduce run snapshots | T1 / T2 | **T1**: T1 is defining the `run.started` event and ContextFile, so adding a few fields is enough, and the engine reads back what was actually loaded rather than relying on the model's self-report |

## Decision

### 1. Bug repair loop (new task T23, design 3.18)

```
Investigate: the agent writes a reproduction test, and the controller confirms on the base commit that it fails (this is the evidence); the test and failure output are stored as platform records
-> minimal fix plan -> confirm (approval is bound to this plan)
-> fresh sandbox restores the reproduction test and confirms again that it fails -> modify -> judge (executed by the controller): reproduction test passes, existing tests do not regress, diff does not exceed the confirmed scope
    ├ diff exceeds scope -> immediately return to confirmation, counted as one attempt (prevents unbounded back-and-forth)
    ├ not passed -> hand the failure output back to the agent to modify again, by default at most 3 attempts (including the first)
    └ rounds exhausted / budget exhausted / two consecutive rounds with the same failure signature (no progress) -> NEEDS_HUMAN, with evidence attached, ticket retained
-> passed -> create PR (idempotent) -> human merge
```

- The judge is rules, not a model. "Claiming it is fixed without running the tests" is blocked by the judge directly, and is not left for RSI to learn.
- Existing tests use the test command in the project configuration. In evaluation, hidden tests (the test patch) do not enter the repair loop's container, and are run separately by the evaluation framework only after delivery.
- For bugs that cannot be reproduced with tests (decided by the author): first ask once for reproduction conditions; if a failing reproduction test still cannot be written, deliver only the investigation conclusion and move to `NEEDS_HUMAN`, without automatically modifying code. Reason: without a reproduction test the judge has no evidence that "it is fixed".
- feature_request can reuse this loop (with the judge replaced by a pre-written acceptance test), but this is not accepted in this phase.

### 2. Trade-offs on the article's practices

**Worth doing** (mostly rules, low cost):

1. The repair loop (previous section).
2. **Run snapshot**: each run records the pi and model versions, the rule files actually injected (repository, path, source commit, hash), and the evaluation configuration version. The engine reads back from the loader what was actually loaded, rather than copying the input parameters.
3. **Three-state evidence**: the in-house retrieval and file-reading tools distinguish "complete / partial or truncated / failed", and do not return all three as empty results.
4. **Approval bound to the plan**: when the actual diff exceeds the scope of the approved plan (e.g. changes files not listed), confirm again.
5. **PR idempotency**: deduplicate with a stable key, and check whether one was already created before retrying.
6. **Three-state investigation conclusions**: each conclusion is labeled "supported by evidence / contradicted by evidence / insufficient evidence". Finding no evidence is not the same as having counter-evidence.
7. **RSI feedback is verified first**: after verification against the original trajectory, classify by "the earliest step at which it failed", with the model proposing suggestions and the author making the call. Model self-assessment or agreement does not count as verification.
8. **Freeze the failure baseline to prevent score gaming**: before changes, freeze the errors, evidence and failing steps; use different repositories for the development and held-out sets where possible, report problems from the same repository separately along with their share; handing to a human or `NEEDS_HUMAN` counts as unresolved, and the error count cannot be reduced by handing off to humans; reference answers must not enter prompts, skills or memory (candidate changes are scanned before submission).

**Done in simplified form**:

- 1-2 candidates per round, chosen by the author; no multi-objective candidate search.
- Experience memory only adds three fields: applicable conditions, known counterexamples, and invalidation conditions.
- Reporting convention: only say "this class of failure is fixed, and there is no regression beyond fluctuation on the held-out set", and do not write "success rate improved by X%". With a few dozen problems, one problem accounts for 2-3%.

**Not done**:

- Meta-improvement (see the table above).
- RSI modifying tool code: still the second tier of 013. When a tool has a bug it is only recorded, and the author fixes it manually.
- Causal inference and denominator-proportion statistics (DoWhy, CausalImpact, etc.): there is no production traffic, and evaluation problems have hidden tests that judge directly.
- Shadow runs, canary releases, online acceptance windows, automatic triggering: there is no production environment, and RSI is triggered manually by the author (013).
- A separate invariant and fault-injection test set: truncation and failure are covered only in the retrieval tool's unit tests (item 3).
- AIOpsLab-style isolated-environment benchmarks: SWE-bench's Docker environment is our isolated environment.

### 3. Relationship with 013

All decisions of 013 are kept: L2 autonomy level, Tier 1 scope, forbidden zone, one change per round, human approval, manual trigger, budget and stop conditions. The forbidden zone is expanded: the repair loop's judge and its configuration (round cap, test command, scope rules), as well as RSI's own attribution, proposal and validation process (including its prompts, skills and code), are also not modifiable; otherwise the optimizer could bypass "no meta-improvement" via Tier 1 (skills, prompts, configuration). This record only adds feedback verification, failure-point classification, held-out set design, run snapshots and the reporting convention, as well as the middle-layer repair loop.

## Rationale

- The repair loop is the core of loop engineering and a direct source of bug_fix quality; the judge is entirely rules, so it is testable and cheap.
- RSI's attribution depends on the per-round records and run snapshots left by the repair loop. Without snapshots, one cannot tell which version a given failure came from.
- Trade-offs are made at the scale of "one reviewer, a few dozen problems": whatever can be written as rules is written as rules, and whatever needs large samples or production traffic is not done.

## Consequences

- New task T23 (depends on T6), recommended order after T6 and before T9; T9 and T21 change to depend on T23; T22 depends on T1-T21 and T23.
- T1 plan change: `run.started` reports the run snapshot, and ContextFile carries a hash; corresponding tests must be added.
- The state machine adds `VERIFYING` and `NEEDS_HUMAN`.
- **Condition for reassessing meta-improvement**: when the held-out set has >=100 problems and there is real data, write a new record to reassess and supersede the relevant clauses of 013.
- The papers and materials cited in the article (GEPA, Reflexion, ACE, DSPy, Datadog Bits, etc.) have not been verified against the originals; they must be consulted before being written into external materials.
