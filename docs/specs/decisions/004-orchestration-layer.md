# 004: The orchestration layer uses a local small model for understanding and rules for routing

- **Status**: Confirmed; partly revised by 018 (permissions are handed to the enterprise system; the approval flow is dropped)
- **Date**: 2026-11-08
- **Related**: proposal.md R11, S10 / design.md 3.3-3.7

> Once confirmed, the body of this record is not modified. To change the decision, write a new record and change this record's status to "Superseded by NNN".

## Background

Requirements in enterprises often arrive as tickets: the description, comments, attachments and linked tickets are mixed together, and information is often incomplete. Handing a ticket directly to an agent may lead it to force a fix when information is insufficient, or to handle it the wrong way (for example, changing code directly when investigation is what is needed). A layer is needed above the agent to turn requirements into executable tasks and to decide how to handle them.

## Alternatives

| Option | Pros | Cons |
|---|---|---|
| A. No such layer; tickets go directly to the agent | Simplest | Wastes tokens when information is insufficient, and delivers PRs that seem to fix the problem but do not; the handling method cannot be controlled by project rules |
| B. Let the main model (the agent itself) read the ticket first and decide what to do | Strong comprehension | High cost; the decision is made by the model, making determinism and permission boundaries hard to guarantee |
| C. Local small model for understanding + deterministic rule routing | Cheap, fast, data stays with the deploying party; routing is auditable and configurable; classification is separate from permissions | The small model may misunderstand; categories must be defined, output validated, and waiting states designed |

## How pi works

pi has no such layer. It receives user input directly and starts the agent loop, with no ticket understanding, classification routing or approval.

## Decision

Adopt Option C:

- The local small model is responsible only for understanding: extracting fixed fields with source quotes from the original text, and giving a classification suggestion.
- The orchestration layer handles the deterministic parts: validation, requesting supplements, assembling context, routing within the permitted scope according to project routing rules, and advancing the task state machine.
- The orchestration layer only initiates and chains steps; approval, permissions, cancellation and budget are handled by their own services.
- Categories: `code_qa`, `bug_triage`, `bug_fix`, `feature_request`, `change_review`, `support_request` (`access_request`, `environment_issue`), `unknown`. Routing uses only the "handling category", not the root cause.
- Start from the category with the least permission; escalation must be confirmed; all waiting shares one resumable state mechanism; on timeout, this round of automatic handling ends and the ticket is retained.
- **Model classification cannot replace permission judgment; "changing the classification" and "authorizing execution" are two separate operations.**
- When the local model is unavailable, preprocessing is skipped, and the original ticket goes directly to the engine with a marker.

## Rationale

- The author wants to add local deployment and fine-tuning capabilities, and ticket understanding is a task with clear boundaries that can be fine-tuned and have its accuracy tested directly (see 006).
- Separating "understanding" from "deciding" makes routing results configurable and auditable, and immune to content injected into tickets.
- Starting from least permission and requiring confirmation for escalation meets enterprise security requirements for agents.

## Consequences

- A batch of public issues must be manually annotated as the evaluation set for classification and extraction.
- Evaluation must prove this layer is useful (S10): 2x2 comparison, classification and extraction accuracy, small model vs main model. If the data shows it is useless, record that honestly.
- Several new contracts: ticket understanding output, routing rules, task state, approval.
