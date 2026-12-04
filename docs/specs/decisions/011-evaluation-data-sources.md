# 011: Data sources for evaluation and fine-tuning

- **Status**: Confirmed
- **Date**: 2026-11-08
- **Related**: proposal.md R2, R9, R11, Section 5 (hardware) / design.md 3.11 / tasks.md T2, T6, T7, T13

> Once confirmed, the body of this record is not modified. To change the decision, write a new record and change this record's status to "Superseded by NNN".

## Background

The project needs objective, reproducible evaluation (R2), covering end-to-end fixing, ticket classification and extraction, retrieval, each workbench mode, cross-repository work, and poisoning defense, and also needs to prepare data for fine-tuning the ticket-understanding small model. The project has no enterprise data and can only use public or synthetic data. The author prefers using issues from a large number of real repositories.

## Alternatives

| Option | Pros | Cons |
|---|---|---|
| A. Build all small repositories ourselves | No contamination, controllable | Small scale, far from real scenarios, cannot be compared with the community |
| B. Use only the SWE-bench family | Real issues, objective test-based judgment, ready-made Docker environments | Covers only `bug_fix` (and a few features); old problems may have been seen by models; mainly Python; images are mainly x86 |
| C. SWE-bench family as the main source, other categories synthetic, test sets from real data with manual annotation | Balances realism, coverage and verifiability | Synthetic data has risks such as distribution bias, possibly wrong answers, and bias toward the generating model, and needs rules to constrain it |

## How pi works

Not applicable.

## Decision

Adopt Option C:

- End-to-end development set: a subset of SWE-bench Verified; held-out set: new tasks in SWE-bench-Live after the training cutoff date (if Live stops updating, use SWE-rebench split by month).
- Test set for ticket classification and extraction: original issues from the same batch of repositories, manually annotated; the fine-tuning training set comes from other repositories, annotated by a strong model with manual spot checks, plus synthetic tickets.
- The remaining categories and poisoning tests use synthetic data, borrowing SWE-smith's "build the answer first, then the problem" approach, and obeying the synthesis rules in design 3.11 (automatic verification, manual spot checks, the generating model separate from the model under evaluation, reports noting synthetic data).
- Contamination prevention: the held-out set uses only problems after the cutoff date; during evaluation, retrieval can only see content before the task's base version; PR descriptions and review comments can only see content that existed when the issue was created.
- Runtime environment: the Mac runs only smoke tests; formal evaluation rents an x86 cloud server (CPU only needed), which can be shared with the GPU server during fine-tuning.

## Rationale

- The SWE-bench family provides real issues and objective test-based judgment, with ready-made environments, suited to end-to-end evaluation.
- Datasets updated monthly allow the held-out set to use only problems the model has not seen, solving the "seen the problems" issue; bias in the development set roughly cancels out in relative comparisons, but final conclusions are based on the held-out set.
- This project's retrieval service includes commit history; without time truncation the fixing commit would leak the answer directly, which is a risk specific to this design.
- "Build the answer first, then the problem" lets the ground truth of synthetic data be checked by code, without depending on the generating model's judgment.
- The image architecture problem is unrelated to GPUs and can be solved with a CPU-only x86 cloud server.

## Consequences

- When T2 starts, the development set size, the training cutoff date of the Qwen used and the starting month of the held-out set, and the model used to generate synthetic tasks must be determined.
- The evaluation framework must support remote Docker hosts and time truncation of retrieval.
- The classification and extraction test set must be manually annotated.
- Reports do not cite third-party leaderboard scores, and note that development set scores may be inflated and which results come from synthetic data.
