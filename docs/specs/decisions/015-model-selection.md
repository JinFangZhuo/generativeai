# 015: Model selection

- **Status**: Confirmed; the way the main model is selected, the channel for calling Kimi, and the version-pinning convention for APIs have been superseded by 017 (2026-11-25); the "Local small model / fine-tuning target" row has been paused by 022 (2026-11-30)
- **Date**: 2026-11-09
- **Related**: proposal.md Section 5 (models, hardware), R9, S8 / design.md 3.11, 3.12 / tasks.md T1, T2, T13

> Once confirmed, the body of this record is not modified. To change the decision, write a new record and change this record's status to "Superseded by NNN".

## Background

The author prefers models from Chinese vendors. Models play several roles in the project: the development main model, the local main model, the local small model (ticket understanding and fine-tuning target), the strong model used as an evaluation reference, the synthetic-data generation model, and the Claude Code control group in the 2x2. The product premise is "code and data stay with the deploying party", so the main model must be locally deployable; the author's Mac has only 16 GB of memory; development and evaluation use public data and can use APIs.

## Alternatives

The main model must simultaneously satisfy: open weights with a license permitting commercial use; deployable on one or two GPUs on a single machine; good at agentic coding with stable tool calling; has an API version.

| Vendor | Situation (second half of 2026, from third-party sources, pending official verification) | Suitable as main model |
|---|---|---|
| Qwen | Most complete range of sizes, from a few B to over a trillion; has dedicated coding agent models (Qwen3-Coder-Next 80B-A3B, Qwen3.6-35B-A3B); mostly Apache 2.0 | Suitable |
| DeepSeek | V4.x, extremely cheap API, MIT; open weights of several hundred B | Hard to deploy on a single machine, not suitable as the local main model |
| Kimi | K2.6, among the top open models for agentic coding; trillion-scale | Hard to deploy on a single machine, suitable as a reference |
| GLM, MiniMax | GLM-5.1, M2.7, similar capability | License and scale not found |

Whether the development main model should use a flagship closed-source API or the API of a deployable model: the former may perform better, but the same model cannot be deployed locally at launch, so neither the results nor the evaluation conclusions would transfer; for the latter, development and launch use the same model, and switching is closer to "just changing configuration".

## How pi works

pi supports multiple vendors' models and OpenAI-compatible local services through pi-ai (`models.json`), and does not prescribe which vendor's model to use.

## Decision

| Role | Choice |
|---|---|
| Main model for development and routine evaluation | The **API version** of an open-source Qwen coding model that can be deployed locally: candidates Qwen3.6-35B-A3B (preferred) and Qwen3-Coder-Next, to be chosen after comparison on a small subset of the development set in T2 |
| Local main model (product default) | The **same model** as the development main model, deployed on a rented GPU in T13 |
| Local small model / fine-tuning target | A Qwen 3.x instruction model of about 4B, which can run on a 16 GB Mac |
| Strong model for evaluation reference | Kimi K2.6 (API) |
| Synthetic data generation | DeepSeek V4.x (API), from a different vendor than all models under evaluation |
| Claude Code group in the 2x2 | Claude, the sole exception, used only in evaluations on public data |

All models have their versions pinned; after a version changes, old evaluation results cannot be compared directly.

## Rationale

- Qwen is the only family that satisfies "API for development, single-machine deployment, small-model fine-tuning" at the same time; development and launch use the same model, so evaluation conclusions transfer.
- Kimi serves as a capability ceiling reference from a different vendor; DeepSeek is cheap and unrelated to the evaluation subjects, suitable for generating data.
- The final main model is chosen by this project's own evaluation, not by citing vendor or third-party benchmark scores.

## Consequences

- Before T1 starts, verify: the candidate models' API platforms and prices, whether tool calling works normally when called through pi, each model's training cutoff date (which determines the held-out set's starting month), and licenses.
- T2 adds a small-scale comparison for main model selection.
- T13 deploys the same main model and compares the gap between local and API versions; the tool-call parsing configuration is a common pitfall.
- The author must prepare an API key for Bailian (or SiliconFlow); the Kimi and DeepSeek keys are needed only at T2.
