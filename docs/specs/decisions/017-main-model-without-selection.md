# 017: The main model is set directly to Qwen3.6-35B-A3B, and Kimi is called through Bailian

- **Status**: Confirmed
- **Date**: 2026-11-25
- **Related**: proposal.md Section 5 (models) / design.md 3.11 / tasks.md T2 acceptance 6, 10 / partially supersedes `015-model-selection.md` (how the main model is selected, the channel for calling Kimi, the convention for version pinning)

> Once confirmed, the body of this record is not modified. To change the decision, write a new record and change this record's status to "Superseded by NNN".

## Background

015 settled two things to be carried out in T2: the main model would be chosen between the two candidates Qwen3.6-35B-A3B and Qwen3-Coder-Next after comparison on a small subset of the development set; the strong model for evaluation reference would be Kimi K2.6. T2's start-of-work verification (`docs/reviews/step02-eval-framework.md`, "0. Start-of-work verification", 2026-11-25) found:

1. `qwen3-coder-next` returns 404 `model_not_found` on the Bailian Beijing endpoint, and is absent from the 191 models visible to the current key; it also could not be called during T1's start-of-work verification (0C).
2. Moonshot's official documentation has marked `kimi-k2.6` as deprecated: the K2 series has been closed to new registrations since 2026-10-31 and is expected to be fully offline by the end of December 2026. `kimi-k2.6` on Bailian can be called with the existing Bailian key (input / output 6.5 / 27 yuan per million tokens).
3. A deviation recorded at T1 wrap-up: API models have no dated snapshots, so "all models have their versions pinned" can only be achieved on the API side by pinning the model ID (T1 implementation notes, "T1 wrap-up" 5.5 item 3, where it was agreed to append a record at T2).

## Alternatives

| Question | Option | Pros | Cons |
|---|---|---|---|
| Second candidate | A. Replace with `qwen3-coder-flash`, available on Bailian | Keeps "chosen by this project's evaluation" | Its correspondence to open weights needs verification; extra selection cost |
| | B. Find another channel to call Qwen3-Coder-Next | Keeps the original candidate | Needs a new key; with a different platform, price and latency become less comparable |
| | C. Drop selection and use Qwen3.6-35B-A3B directly | Saves selection cost and time; 015 already leaned toward it | 015's "chosen by this project's evaluation" no longer holds |
| Kimi channel | A. Call `kimi-k2.6` through Bailian | Same key and same bill as Qwen, simple reconciliation; model unchanged | Unknown how long Bailian will host it |
| | B. Moonshot official endpoint | Official channel | New registrations closed; cannot be reproduced after it goes offline at the end of December |
| | C. Switch to `kimi-k3` / `kimi-k3.1-pro` | Will not go offline soon | Deviates from 015's reference model; price and capability unverified |

## How pi works

pi supports multiple vendors' models and OpenAI-compatible endpoints through pi-ai, and prescribes neither which vendor's model to use nor the channel.

## Decision

The author decided on 2026-11-25:

- **Main model**: set directly to Qwen3.6-35B-A3B (Bailian `qwen3.6-35b-a3b`); T2 does no main model selection; what T13 deploys locally is still the same model.
- **Strong model for evaluation reference**: still Kimi K2.6, called through Bailian (`kimi-k2.6`), not through the Moonshot official endpoint.
- **Version pinning convention**: API models are pinned to the model ID and the calling channel; the platform has no dated snapshots, so the weights behind the same model ID may be updated by the platform, and evaluation reports state the run date.

## Rationale

- The second candidate is unavailable on the existing channel, and finding another channel or changing models would require extra verification and cost; 015 already leaned toward Qwen3.6-35B-A3B, and it has already completed tasks through pi in T1 acceptance.
- Kimi serves only as a reference and does not take part in selection; calling it through Bailian leaves the model unchanged and avoids the non-reproducibility caused by the official endpoint going offline.

## Consequences

- The statement "the main model was selected by this project's evaluation" no longer holds, and resumes and reports must not say so; one can only say "the main model was chosen following 015's preference, and T2 measured its baseline".
- If the main model is to be changed later, a new decision record must be written, with a paired comparison against the current main model on the development set.
- Bailian may stop hosting `kimi-k2.6`. When the held-out set is re-enabled and the T2 baseline needs to be rerun (tasks.md T2 acceptance 1), if it cannot be called by then, choose a new reference model and write a new decision record.
- `MOONSHOT_API_KEY` is not used in T2.
