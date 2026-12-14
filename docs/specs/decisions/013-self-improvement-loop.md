# 013: Self-improvement loop (RSI)

- **Status**: Confirmed; partly revised by 018 (proposals go through PRs; for the MVP form, see 018 decision 10)
- **Date**: 2026-11-08
- **Related**: proposal.md R14, S13 / design.md 3.17 / tasks.md T21

> Once confirmed, the body of this record is not modified. To change the decision, write a new record and change this record's status to "Superseded by NNN".

## Background

The author wants to bring recursive self-improvement (RSI) into the coding agent: the system continuously optimizes its own capability components by executing tasks, obtaining feedback and validating improvements, forming a closed loop of "execute -> evaluate -> improve -> execute again". A coding agent naturally changes code, and it is itself made of code, prompts and configuration, so it is suited to this. The key questions are which layer to improve, and whether the engineering effort and risk are controllable.

## Alternatives

| Layer | What to improve | Engineering effort and risk |
|---|---|---|
| Model layer | Repeatedly fine-tune the model using trajectories | Very large: each round needs training, GPUs and evaluation, with cycles measured in days |
| **System layer** | Prompt supplements, skills, routing rules, retrieval configuration, tools and code | Medium: the evaluation framework, modifiable configuration surface, PR delivery and approval process are already in the spec |
| Experience layer | Memory, skill library | Already covered by long-term memory (R13) |

Modifiable scope within the system layer:

| Tier | Content | Conclusion |
|---|---|---|
| Tier 1 | Skill text, prompt supplements, routing rules, retrieval implementation choice and parameters, experience memory | Do first |
| Tier 2 | Tool and extension code | Later; must be validated in a sandbox and reviewed by a human |
| Forbidden zone | Evaluation sets, scoring logic, policy service, permissions, approval, tool interception extension | Never modifiable |

## How pi works

pi contains no self-improvement mechanism.

## Decision

- Do system-layer self-improvement, with autonomy level L2 (policy autonomy): humans set goals, evaluation criteria and boundaries; the system attributes causes, proposes improvements and validates them itself, and they take effect after human approval.
- Tier 1 scope; the forbidden zone is enforced by code.
- Root cause maps to improvement method: missing knowledge -> memory or retrieval configuration; wrong strategy -> prompt supplement or routing rule; tool problem or insufficient model capability -> record only.
- Each round changes only one thing, submitted as a PR; before/after comparison on the development set, repeated multiple times; the adoption criteria look at success rate together with the proportion handed to humans, number of follow-up questions and cost, and require that other tasks do not regress; a human approves the merge; the held-out set is reviewed periodically.
- Triggered manually by the author, with a budget cap per round, a cap on the number of rounds and automatic stop on low returns; changes can be rolled back by version; each round is fully recorded (including those not adopted).

## Rationale

- The parts needed at the system layer (evaluation, modifiable configuration, PRs, approval) are already in the spec, and only need to be chained into a loop, so the engineering effort is controllable (one task).
- Essentially it automates the project's eval-first development approach, and has data to talk about.
- Using whether tests pass as the main criterion is more objective than letting the model grade itself; the forbidden zone and multi-metric adoption criteria prevent "changing the exam paper" and "gaming the score".
- Not exceeding L2: no autonomous exploration of new environments, no letting the optimizer improve itself, no automatic model fine-tuning inside the loop.

## Consequences

- New task T21, depending on evaluation, the orchestration layer, approval, PR delivery and skill distribution.
- Evaluation cost grows with the number of rounds, so a budget must be set and reported before running.
- There is no real business traffic, so no online canary release is done; validation on the development set plus review on the held-out set replaces it, and reports note this.
- The papers cited in the reference materials supplied by the author (RSIAgent, and the five-level RSI autonomy framework) have not been verified; the originals must be consulted before writing them into external materials.
