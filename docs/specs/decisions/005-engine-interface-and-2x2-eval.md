# 005: Unified engine interface and the 2x2 comparison

- **Status**: Confirmed; annotated by 018 (the pi adapter is now based on pi-agent-core)
- **Date**: 2026-11-08
- **Related**: proposal.md R1, S10 / design.md Sections 1, 3.11

> Once confirmed, the body of this record is not modified. To change the decision, write a new record and change this record's status to "Superseded by NNN".

## Background

In the author's architecture diagram, the execution layer reads "AgentLoop · Default Pi" and "Unified interface · replaceable implementations". The author wants pi to be the default engine and Claude Code to serve as the control group. The concern is that Claude Code is itself stronger than pi, so once placed in the same orchestration layer, the results would be confounded by engine capability and could not show the value of the orchestration layer.

## Alternatives

| Option | Question it can answer | Cons |
|---|---|---|
| A. The orchestration layer acts only on pi; compare with and without it | Whether the orchestration layer helps pi | Cannot answer "is it better than general-purpose tools", and does not show whether it helps a strong engine |
| B. Claude Code alone vs pi + orchestration layer | Whether the platform is better than a general-purpose tool | Engine, model and orchestration layer, three variables, are mixed together |
| C. 2x2: pi / Claude Code x with / without orchestration layer | The improvement the orchestration layer gives each engine (compared within the same engine, so engine strength cancels out); whether the orchestration layer's value depends on the engine; platform vs general-purpose tool | Two adapters must be written, and the number of evaluation runs doubles |

## How pi works

pi does not involve multiple engines. It is a single Harness.

## Decision

Adopt Option C:

- The orchestration layer depends only on the unified engine interface defined by this project; pi and Claude Code each have an adapter.
- pi is the product's default engine; Claude Code is used only in evaluations on public data and does not enter the product (it would send code to an external service, violating "data stays with the deploying party").
- Whether to add a further "pi + Claude model" group to separate the effects of engine and model is decided when the evaluation plan is drawn up.

## Rationale

- Each comparison changes only one variable, so "Claude Code is stronger" does not interfere with the conclusion on "whether the orchestration layer is useful".
- If the orchestration layer also improves Claude Code, its value does not depend on the engine, which is the most convincing result.
- The unified interface keeps the service layer from binding to pi's internal details, so upgrading or replacing the engine later has less impact.

## Consequences

- `contracts/engine.md` must be defined, and it must be verified whether Claude Code (Claude Agent SDK) provides capabilities such as interception before tool execution; where engine capabilities differ, the interface is designed around the least common capability, and differences are noted in reports.
- Evaluation cost increases.
- Engine differences and model differences (Claude Code uses a Claude model, pi uses Qwen) are mixed together, and this must be noted in reports.
