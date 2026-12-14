# 020: The evaluation control group becomes Claude Code (same model), no longer compared with pi-coding-agent

- **Status**: Confirmed (2026-11-29); decision 3 and item 12 have been superseded by 021
- **Date**: 2026-11-29
- **Related**: proposal.md R1, S10, Section 1 "the Agent engine reuses pi", Section 5 model constraints / design.md 3.11 (control group) / tasks.md T2 (acceptance 6), T12, T24 (acceptance 7), T28 / **revises** 018 decision 6 ("using pi-coding-agent as the evaluation control") and decision 12 ("the Claude Code control is not in the MVP"); annotates 005

> Once confirmed, the body of this record is not modified. To change the decision, write a new record and change this record's status to "Superseded by NNN".

## Background

018 set: the engine switches to pi-agent-core, with pi's own Harness (pi-coding-agent) as the evaluation control group; T2's dev-v1 Qwen baseline is the control group's data. On 2026-11-29, while preparing to rent a server to run this baseline, the author changed what is compared against:

> "No need to run this; in the end it should be compared with something like Claude Code, no need to compare with pi- coding-agent anymore"

## Alternatives

| Option | Pros | Cons |
|---|---|---|
| A. Claude Code connected to the same Qwen3.6-35B-A3B | The two groups differ only in the harness, so differences can be attributed; cost on the same level as the Qwen baseline | Anthropic does not support routing Claude Code to non-Claude models; Claude Code's prompts and tools are tuned for Claude, so the results represent "Claude Code's harness on Qwen", not the Claude Code product |
| B. Claude Code with Claude's own model | Shows the gap with a top product | Model differences and harness differences are mixed together; a rough estimate from public data is 10–60 USD for the 30 dev-v1 problems, 10–60% of the budget |
| C. Do both groups | Both conclusions are available | Largest cost and workload |

## How pi works

Not applicable. pi-coding-agent is no longer the control group; pi-agent-core and pi-ai remain the basis of this project's engine (the rest of 018 decision 6 is unchanged).

## Decision

The author's decision of 2026-11-29:

1. **The control group becomes Claude Code, no longer compared with pi-coding-agent** (verbatim in "Background").
2. **Claude Code uses the same model, Qwen3.6-35B-A3B** (of the two options the author chose "the same Qwen3.6", i.e. option A).
3. **The planned server runs (the pi-coding-agent baseline, the noise floor, the hard-problem probe) are all paused, waiting for the core version** (the author chose "pause all, wait for the core version"): after T24-2 (pi-agent-core + bash only) is done, rent a server once, and in the same session run the probe, the baseline and the noise floor with our own version.

**Feasibility verification** (approved by the author on 2026-11-29, "approve the verification calls, go ahead"; the three calls cost about 0.01 yuan in total):

- Bailian's Anthropic-compatible endpoint `https://dashscope.aliyuncs.com/apps/anthropic` accepts `qwen3.6-35b-a3b` (this model is not in its documented support list, but works in practice): `POST /v1/messages` returns 200 and an id starting with `msg_`, with content containing `thinking` and `text` blocks.
- Claude Code 2.1.332, `claude -p --bare --output-format json`, with environment variables `ANTHROPIC_BASE_URL`, `ANTHROPIC_API_KEY` (Bailian key), `ANTHROPIC_MODEL` and the three `ANTHROPIC_DEFAULT_*_MODEL`, `CLAUDE_CODE_SUBAGENT_MODEL` all set to `qwen3.6-35b-a3b`: exit 0, correct reply; there is one `[claude-code:unrecognized_model]` notice.
- Tool calls: `--allowedTools "Bash(wc:*)"`, `--output-format stream-json`; the model calls Bash to run `wc -c note.txt`, and after getting the result answers correctly, 2 turns in total.
- `--bare` mode provides only 3 tools (Bash, Edit, Read), and is not the full Claude Code.

## Parts proposed by AI and confirmed or modified by the author

The author on 2026-11-29: "020 confirms option A and AI proposals 2, 5, 6, 7, 8, 9. Submit after the following modifications", and gave modifications to items 1, 3, 4, 5, 10 and added items 11, 12 (items marked "author modification" below are the author's intent, with the original text in quotes).

1. **Use the full Claude Code** (author modification): "Use the full version, but disable WebSearch and WebFetch with --disallowedTools; the task container's outbound network only allows access to the model proxy. Reason: SWE-bench fix PRs are publicly searchable, so network access would leak the answers and also break 'differ only in the harness'. The report states the disabled tools and the reason." Also: use an isolated config directory (`CLAUDE_CONFIG_DIR` pointing to an empty directory in the task container), so the hooks, plugins and MCP on the author's machine are not loaded; pin the version (currently 2.1.332). The task container connects only to the internal network and can only access the model proxy — this is the existing practice of the T2 evaluation framework (`eval/forgepilot_eval/sandbox.py`), applying equally to both groups.
2. **How it runs** (confirmed by the author): run unattended in each problem's SWE-bench container as `claude -p … --output-format stream-json --verbose`, with the same task prompt, the same tool-call limit and the same timeout as our engine; the evaluation framework converts stream-json into this project's events and records (patch extraction and scoring unchanged).
3. **Dangerous-command interception** (author modification: "record the interception counts for both groups and write them into the report; state the permission approach in -p mode"): Claude Code does not go through our interception protocol; its PreToolUse hook calls the same dangerous-command list and rejects on a hit; the interception counts of both groups are recorded and written into the report. The permission approach in -p mode: `--allowedTools` lets through the built-in tools needed to complete the task, `--disallowedTools WebSearch,WebFetch`, and dangerous commands are rejected by the PreToolUse hook; whether `--permission-mode` is also needed, and whether the hook works as usual in this mode, are verified during the smoke test and written into the report.
4. **Sampling parameters and context** (author modification): temperature and top_p are injected uniformly by the same model proxy (see item 11); `CLAUDE_CODE_MAX_CONTEXT_TOKENS=262144`, `CLAUDE_CODE_MAX_OUTPUT_TOKENS=8192`, consistent with our model configuration. The author: "During the smoke test, verify from the proxy log whether CLAUDE_CODE_MAX_CONTEXT_TOKENS takes effect (at how many tokens automatic compaction actually happens)."
5. **T2** (author modification): "Mark T2 as done, with acceptance 6 noting 'satisfied instead by T28's core-version baseline'; the recomputation of α follows step 3 of gate G." `eval/configs/frozen-baseline-v1.yaml` is kept as a record of the pi configuration, and is no longer referenced by the control group.
6. **T24 acceptance 7 is deleted** (confirmed by the author): without a pi control group, there is no comparison that triggers the fallback; the differential tests against pi's tools are kept (treating pi only as the reference answer).
7. **T12 is rewritten** (confirmed by the author): the Claude Code adapter (items 2, 3) is merged into T28; the 2×2 (with/without orchestration layer) evaluation is still deferred.
8. **T28 is rewritten** (confirmed by the author): what is compared changes from "pi-agent-core version vs pi-coding-agent" to "pi-agent-core version vs Claude Code (same model)"; the approach to the noise floor, paired tests and ablation follows the T28 description (2026-11-29).
9. **Report wording** (confirmed by the author): the conclusion is written as "on Qwen3.6-35B-A3B, this project's harness compared with Claude Code's harness...", not as "better/worse than Claude Code"; it notes that Anthropic does not support non-Claude models and that Claude Code's prompts are tuned for Claude.
10. **Cost and smoke test** (author modification: "pick a medium-difficulty problem for the smoke test; state how Claude Code's --max-turns corresponds to our tool-call limit"): before T28 starts, smoke-test on 1 medium-difficulty problem (15 minutes–1 hour) and quote the cost after measuring. The correspondence (proposed by AI): our limit counts tool calls (100, cancelled on reaching it); Claude Code's `--max-turns` counts assistant turns, and one turn can contain multiple parallel tool calls, so the two are not equivalent. Therefore the evaluation framework counts `tool_use` blocks in stream-json and terminates the Claude Code process at 100 (the same as "cancel on reaching it" for our group), with `--max-turns` set to 200 only as a backstop; the report states this correspondence.
11. **Both groups go through the same model proxy** (added by the author): "Both groups go through the same model proxy. Claude Code's ANTHROPIC_BASE_URL points to the proxy; only a placeholder key is put in the container, and the real key is only in the proxy. The proxy is responsible for: uniformly injecting temperature/top_p (item 4 is now guaranteed by this); recording each raw request and usage, so both groups are billed on the same basis (including Claude Code's auxiliary calls); accumulating cost per task, rejecting once the per-problem limit is exceeded. First verify whether the proxy supports /v1/messages, and report the amount of change."
    - **Verification result (2026-11-29)**: the existing proxy `eval/runtime/model-proxy.mjs` (164 lines) only lets through `POST /<route>/chat/completions`; the log records only metadata (route, status, field names, sampling parameters), not request content or usage; there is no per-task cost accumulation. A placeholder key in the container with the real key only in the proxy is already the current state.
    - **To add**: ① `POST /<route>/v1/messages` forwarded to Bailian's Anthropic-compatible endpoint, with the model fixed (the haiku/sonnet aliases used by Claude Code's auxiliary calls are all rewritten to the same model), temperature/top_p overridden, and server-side tools (such as web_search types) removed; ② each raw request body and usage written into the log file (streaming usage for the two protocols parsed from OpenAI's final chunk and from Anthropic's `message_start`/`message_delta` respectively); ③ per-task cost accumulation: the task identifier is put into the URL path (`/<route>/<task>/…`), the proxy accumulates by the configured unit prices, and returns a clear error once the per-problem limit is exceeded; ④ on the evaluation framework side: write the task identifier into both groups' base URLs, pass the unit prices and the per-problem limit to the proxy, and reconcile with the proxy log after the run.
    - **Amount of change (estimate)**: proxy about +120–180 lines; proxy tests (`tests/unit/model-proxy.test.ts`) about +150 lines; evaluation framework Python about +30–60 lines (this framework code was originally frozen for the pi baseline, and no longer needs to be frozen). About 1 working day.
12. **Three-way same-model comparison** (added by the author): "T28 adds a 'core + bash only' group (the T24-2 output), forming a three-way same-model comparison; how many problems this group runs is decided together after the Claude Code smoke-test quote."

## Rationale

See the author's words. Addition (AI): option A makes the two groups differ only in the harness, so T28's conclusions can be attributed; it does not conflict with the proposal anti-goal "unable to say which capabilities pi provides and which this project built" — the engine is still based on pi-agent-core, only the comparison target changes.

## Consequences

- **018**: "using pi-coding-agent as the evaluation control" in decision 6 and "the Claude Code control is not in the MVP" in decision 12 are revised by this record, noted in the status line; the rest is unchanged.
- **CLAUDE.md**: "with pi's own Harness (pi-coding-agent) as the evaluation control" at the top changes to Claude Code (same model) as the evaluation control.
- **proposal**: the control-group wording of R1, Section 1, the Section 5 model constraints ("except for the Claude Code control group" no longer applies; both groups use Qwen), the 2×2 description in S10.
- **design 3.11**: the control-group definition.
- **tasks**: the T2 acceptance 6 note, T12 status, T24 acceptance 7, T28 goals and acceptance.
- **Plans**: Task 3 of `docs/plans/2026-11-29-T2-baseline-and-hard-probe.md` is paused (the outputs of Tasks 1 and 2 are kept: the freeze record, the noise-floor subset, the hard-problem candidates and the localization probe can all be used for the core version); `docs/plans/2026-11-28-T24-core-engine.md` drops T24-8, and gate G changes to wait for the core version's data.
- **Risk**: Claude Code's compatibility with non-Claude models depends on uncommitted behavior of both Bailian and Claude Code, and version upgrades may break it — pin the version; in long tasks, thinking blocks, parallel tool calls, etc. may cause problems, to be verified first during the T28 smoke test.
