# 022: Pause the local small model (including T1's Ollama path)

- **Status**: Confirmed (2026-11-30, author: "022 confirmed, change the specs per the draft")
- **Date**: 2026-11-30
- **Related**: **revises** 015 (the "Local small model / fine-tuning target" row) / proposal.md R9, R11, S8, Section 5 "Hardware" / design.md Section 2 module table, 3.3, 3.12 / tasks.md T1 (acceptance 3, 4, required environment), T6, T13, T19, T20, T24 (acceptance 3)

> Once confirmed, the body of this record is not modified. To change the decision, write a new record and change this record's status to "Superseded by NNN".

## Background

015 gave the project a "local small model" role: a Qwen 3.x instruction model of about 4B, running on a 16GB Mac, used for ticket understanding (R11), pre-filtering and recall selection in the memory service, and as the first fine-tuning target (R9, T13). On this basis T1 acceptance 3, 4 required "try to complete a task with a small Qwen model deployed with Ollama on the Mac" and recording the result.

On 2026-11-30, while checking the sampling parameters of T1's real run during T24-5 rework, the author asked "why use ollama", and then said:

> "No more connecting local models through ollama"

> "Don't use any of them for now" (confirmed scope: both T1's Ollama path and 015's local small model role are not used for now, and the specs need to change)

Current state: the tasks that use the local small model, T6 (ticket understanding and routing), T13 (local deployment and fine-tuning), T19, T20 (long-term memory versions two and three), have all been deferred by 018, and the MVP (T24–T32) does not use the local small model; the MVP version of ticket triage (T27) uses the main model through pi-ai. So the only thing still using it right now is the Ollama part of T1 acceptance 3, 4, while T24 acceptance 3 requires re-running all of T1's acceptance on core.

## Alternatives

| Option | Pros | Cons |
|---|---|---|
| A. Delete only T1's Ollama part, keep 015's small model role | Smallest change | Does not match the author's "don't use any of them for now" |
| B. Pause the local small model role (including T1's Ollama part), decide again when T6/T13/T19 resume | Specs consistent with the current state; no longer maintaining an unused local inference environment | The "local small model fine-tuning" part of R9 is put on hold; on resuming, model selection and deployment must be redone |
| C. Completely delete the small model role and the fine-tuning part of R9 | Cleanest | Irreversible, beyond "not for now" |

## How pi works

Not applicable. pi connects to any OpenAI-compatible service only through `models.json`, and does not prescribe model roles.

## Decision

The author's decision of 2026-11-30: **option B**.

1. 015's "Local small model / fine-tuning target" role is **paused**, not deleted; when to resume: before any of T6, T13, T19 starts, at which point model selection (model and inference service) is redone and a new decision record written.
2. T1 acceptance 3 drops "try to complete a task with a small Qwen model deployed with Ollama on the Mac..."; acceptance 4 drops "record the results with the local small model truthfully"; the required environment drops Ollama. "Switching between API and local changes only configuration, not code" is instead verified by T13 (renting a GPU to deploy the same main model).
3. When T24 acceptance 3 re-runs T1, items 3 and 4 run only the API version of the Qwen main model.
4. Code and configuration: delete the Ollama entry in `config/models.example.json`; rewrite `tests/T1-regression.md` accordingly; the recorded `tests/fixtures/pi-events/real-ollama-audit-event.jsonl` is kept as test data (it is only test data and does not need Ollama).
5. Sampling parameters for T1's real run: only the Bailian path remains; `scripts/t1-real-run.ts` starts `model-proxy.mjs` before the runner, with sampling parameters the same as the control group (`eval/configs/qwen3.6.yaml`: temperature 1.0, top_p 0.95); only the script changes, not product code (consistent with line 121 of the T24 plan).

## Rationale

See the author's words in Background. The MVP does not use the local small model; keeping an unused local inference path only adds maintenance and acceptance burden. Pausing rather than deleting keeps the direction of R9.

## Consequences

- **015**: the status line notes "the local small model row has been paused by 022".
- **proposal.md**: R9 notes that the local small model and fine-tuning parts are paused (022); R11 notes that understanding is now done by the main model through pi-ai (same as T27), with small-model understanding paused; the S8 item "ticket understanding: small model original, after fine-tuning..." is paused; the Section 5 "Hardware" row notes that the Mac no longer runs local models.
- **design.md**: the three module-table rows "orchestration layer: understanding", "local inference service", "fine-tuning pipeline", and the small-model parts of 3.3 and 3.12, are noted as paused (022).
- **tasks.md**: T1 acceptance 3, 4 and the required environment are changed per decision 2 (the original text kept with strikethrough, quoting the author's words); the T6, T13, T19, T20 status notes add "local small model paused (022)"; T24 acceptance 3 adds decision 3.
- **Risk**: when resuming the local small model, data and evaluation for ticket understanding and memory pre-filtering must be prepared again; until then, the argument about "code and data stay with the deploying party" relies only on T13's local main model.
