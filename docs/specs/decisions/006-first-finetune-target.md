# 006: The first fine-tuning target is the ticket-understanding small model

- **Status**: Confirmed
- **Date**: 2026-11-08
- **Related**: proposal.md R9, S8 / design.md 3.3, 3.12

> Once confirmed, the body of this record is not modified. To change the decision, write a new record and change this record's status to "Superseded by NNN".

## Background

The author wants to add local deployment and fine-tuning capabilities, while fine-tuning must correspond to a real problem and have evaluation data (anti-goal). The orchestration layer needs a local small model to understand tickets (see 004). In interviews one may also be asked "why use a separate local model instead of letting the main model read the ticket directly".

## Alternatives

| Option | Pros | Cons |
|---|---|---|
| A. Fine-tune the whole agent using agent execution trajectories | Directly improves end-to-end capability | Long flows and multi-turn tool calls make the task hard; requires many trajectories and format conversion; very likely requires renting GPUs; the effect can only be seen in end-to-end success rate, with many influencing factors |
| B. Fine-tune the ticket-understanding small model (extraction + classification) | Fixed input and output, clear task; public issues plus annotation are enough; LoRA on a small model needs little compute; accuracy can be measured directly; it is the very model used in the product | Impact on end-to-end success rate is indirect |

## How pi works

Not applicable. pi does not do model training.

## Decision

Adopt Option B and fine-tune the ticket-understanding small model first. Option A is decided later.

- Evaluation is a three-way comparison: the original small model, the fine-tuned model, and the main model, comparing extraction and classification accuracy, cost and latency.
- Training data may be produced by having a strong model batch-annotate public issues, with manual spot checks.
- The test set must be manually annotated, and must come from repositories that do not appear in the training data.

## Rationale

- The task has clear boundaries, the data is easy to prepare, and the effect can be measured directly, making it suitable for a first fine-tuning.
- The three-way comparison answers "why use a separate local small model" with data: if the fine-tuned model comes close to the main model at much lower cost, the rationale holds; otherwise record this honestly.

## Consequences

- Annotated data must be prepared, and its source decided (proposal Section 6).
- When a strong model annotates the training data, if the test set is not manually annotated, the evaluation can only show "how closely the small model imitates the strong model", so the test set must be manually annotated.
- Whether a GPU must be rented depends on the small model chosen, to be decided when work starts.
