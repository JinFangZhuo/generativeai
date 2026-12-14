# 023: The main model switches to qwen3.8-flash (Bailian API), and local deployment of the main model is paused

- **Status**: Confirmed (2026-12-02, author: "023 confirmed, change the specs on step-24-core")
- **Date**: 2026-12-02
- **Related**: **partially supersedes** 017 (main model) / **revises** 015 (the "local main model" row, the premise "the main model must be locally deployable"), 020 decision 2 and item 4 (the model Claude Code connects to and the context length) / proposal.md Section 1 positioning, R9, S8, Section 5 "Hardware" and "Models", open questions table / design.md 3.11 / tasks.md T2 acceptance 10, T13, T24-S, T28 / top of CLAUDE.md / `config/models.example.json`, `eval/configs/`, model proxy billing

> Once confirmed, the body of this record is not modified. To change the decision, write a new record and change this record's status to "Superseded by NNN".

## Background

015 and 017 set the main model as Qwen3.6-35B-A3B, with the reason "code and data stay with the deploying party": development uses its API version, and the product by default deploys the same model locally (T13).

Verified from 2026-12-01 to 12-02 while discussing the compaction approach (sources: Bailian model page and caching docs, Hugging Face model card, two live tests):

| | qwen3.6-35b-a3b (current) | qwen3.8-flash |
|---|---|---|
| Price (yuan / million tokens, Beijing) | Input 1.8, output 10.8 | Input 0.8, output 2.7, cache hit 0.1 |
| Prefix caching | Not supported (`cacheRead` was 0 for all 93 calls we recorded) | Supports implicit caching, no markers needed; resending verbatim hit 14,336 / 15,099 in a live test |
| Context window | 262,144 | 1,000,000 (max output 131,072) |
| Open weights | Yes | The API version itself has none; what is open-sourced is Qwen3.8-Flash-Next (125B total / 6B active, about 180B including n-gram embedding and MTP, "experimental preview"), and the model card only says flash is "based on" it; Section 2 of the license Qwen Community License 1.0 requires separate authorization for commercial use in an "AI Work Assistant" (AI-assisted programming products) |
| Dated snapshots | None | None |

Offline simulation (`scripts/offline-compaction/cache_sim.py`, 498 trajectories in the open-athena 131k group, at qwen3.8-flash prices): likewise without compaction, 148 yuan with caching, 878 yuan without caching.

Live test of qwen3.8-flash on 2026-12-02 (1 run each, costing less than 0.01 yuan): the OpenAI-compatible endpoint with `enable_thinking` + `thinking_budget` + tool calls works (returns `reasoning_content` and `tool_calls`); the Anthropic-compatible endpoint `https://dashscope.aliyuncs.com/apps/anthropic/v1/messages` returns 200, with content in `thinking` and `tool_use` blocks (020's Claude Code control group can connect to it).

The author on 2026-12-02:

> "I don't want to do local deployment now; can we just switch directly?"

> "Use qwen3.8flash for now"

The formal baseline has not been run yet (`docs/evals/` is empty; T24-S has not started), so switching now does not require re-running an existing baseline.

## Alternatives

| Option | Pros | Cons |
|---|---|---|
| A. Keep qwen3.6-35b-a3b | Development and local deployment use the same model, so evaluation conclusions transfer to local | No caching, cost about 6 times that of B (878 vs 148 yuan on the same batch of trajectories); does not match the author's "don't want to do local deployment" |
| B. Switch the main model to qwen3.8-flash, local deployment of the main model is **paused** (not deleted) | Cheap, cacheable, large window; specs consistent with the current state; the interface is still OpenAI-compatible, so resuming local deployment only requires reselecting the model | "Code does not leave the deploying party" does not hold in the MVP; evaluation conclusions represent only the API model; resuming local deployment requires choosing another model and re-running the comparison |
| C. Switch the API to qwen3.8-flash, local deployment changes to Flash-Next | Keeps local deployment | Not necessarily the same model as the API; a preview release; hardware about 5 times the current; the license restricts programming products; does not match the author's "don't want to do local deployment" |

## How pi works

Not applicable. pi-ai connects to any OpenAI-compatible endpoint through `models.json`; implicit caching does not require pi-ai to send any field (under this project's compat, `cache_control` and `prompt_cache_key` are not sent, `openai-completions.js` lines 557–570), and `usage.prompt_tokens_details.cached_tokens` is mapped to `cacheRead`.

## Decision

The author's decision of 2026-12-02: **option B**.

1. The main model for development, evaluation and the product default changes to Bailian `qwen3.8-flash` (Beijing endpoint), called through pi-ai's OpenAI-compatible interface, with the same compat as now (`thinkingFormat: qwen`, `thinking_budget`).
2. Local deployment of the main model is **paused**: the T13 item "rent a GPU to deploy the same main model, compare local and API" is paused; on resuming, the model is reselected and a new record written. The proposal's positioning changes to "the MVP uses a cloud model API; the model interface is OpenAI-compatible, and connecting enterprise-owned models is not validated in the MVP".
3. The Claude Code control group (020) switches to the same `qwen3.8-flash`, through Bailian's Anthropic-compatible endpoint; the other items of 020 are unchanged.
4. The version-pinning convention follows 017: pin the model ID and the calling channel, and the report states the run date.
5. Billing has three items: uncached input, cached input, output. The `price` of the evaluation configuration adds the cache-hit unit price, and the model proxy bills separately by `cached_tokens` and accumulates the per-problem cost.
6. The frozen configuration is created separately as `frozen-baseline-v2.yaml` (core version, qwen3.8-flash); v1 is unchanged.

### Parameters (author 2026-12-02: "D1 use 260k, D2 and D3 per your suggestion")

- **D1 context limit**: `contextWindow` and `CLAUDE_CODE_MAX_CONTEXT_TOKENS` from 020 item 4 are both set to 262,144 (the model's actual limit is 1,000,000). In Claude Code this value decides when automatic compaction triggers; in this project's engine it is used only to judge whether a failure is a context overflow and therefore not retried (`model-request-retry.ts` line 37), and **does not truncate requests**. In the open-athena 131k group without compaction, the peak p95 is about 93k and the maximum about 150k, rarely hitting the limit.
- **D2 sampling parameters**: the current temperature 1.0 / top_p 0.95 come from the SWE-bench footnote of the Qwen3.6 model card, and have no source for qwen3.8-flash. Step 1 of T24-S checks the Qwen3.8-Flash-Next model card and the Bailian docs; if there are SWE-specific values, use them, otherwise keep 1.0 / 0.95 and note "no official source" in the report.
- **D3 `maxTokens`**: keeps 8,192 (model limit 131,072), consistent with 020 item 4.

## Rationale

- The author no longer requires local deployment, so the selection premise "the main model must be locally deployable" is paused with it; under this premise, qwen3.8-flash is better than the current model on all three of price, caching and window.
- The baseline has not been run yet, so switching now does not waste evaluation budget; switching after T24-S starts would require re-running the baseline and the noise floor.
- The compaction approach (design input `2026-12-01-context-compaction-spine-refold-ace.md` Section 0) has already been revised for prefix caching, consistent with this decision.

## Consequences

- **Specs to change** (after confirmation, change per this list, specs first, then code):
  - proposal.md: line 13 positioning; R9 (the local main model part paused); S8 ("comparing local deployment and the API version of the same main model" paused); Section 5 "Hardware" (GPU for local deployment of the main model), "Models" (line 142); open questions table line 158.
  - 015 status line: note that the "local main model" row and the premise "the main model must be locally deployable" are paused by 023; 017 status line: note that the main model is superseded by 023; 020 status line: note that the model in decision 2 and item 4 is revised by 023.
  - design.md 3.11 and other places stating Qwen3.6-35B-A3B; tasks.md T2 acceptance 10, T13, T24-S, T28; the top of CLAUDE.md "(connected to the same model Qwen3.6-35B-A3B)".
- **Code and configuration to change**: add `qwen3.8-flash` to `config/models.example.json`; create the core-version evaluation configuration (step 1 of T24-S was going to create it anyway) and `frozen-baseline-v2.yaml`; add the cache-hit unit price to `price` in the evaluation configuration, with the model proxy billing by `cached_tokens`; the model ID in `scripts/t1-real-run.ts`; `qwen3.6*.yaml` and v1 are kept as historical records.
- **Existing material**: the smoke runs and problem 1 run with qwen3.6 from 2026-11-26 to 11-28, and the open-athena / mercor offline analysis (Qwen3.6-35B-A3B trajectories), are kept for reference only: behavioral patterns can be borrowed, but specific numbers do not represent qwen3.8-flash.
- **Cost quote**: before T24-S starts, re-quote at the new prices (including cache hits) the cumulative estimate of all planned evaluations and its percentage of the total budget (under 100 USD).
- **Risks**:
  - The API has no snapshots, and the platform may silently update the model; paired comparisons must be finished within the same time window.
  - Implicit caching "does not guarantee hits" and the retention time is "uncertain"; the live test covered only a 2-second interval; whether hits occur after the agent runs tests for a few minutes is measured in T24-S from `cacheRead` statistics.
  - Claude Code connected to qwen3.8-flash has only been verified with a single request; thinking blocks and parallel tool calls in long tasks are verified during the T28 smoke test (same as the risk item in 020).
  - When resuming local deployment, Flash-Next is not necessarily the same model as the API version, and the license restricts commercial use in AI programming products, so it must be assessed separately.
