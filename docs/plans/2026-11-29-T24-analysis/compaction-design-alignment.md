# Compaction Design (Spine + ReFold + ACE): Alignment with the Offline Analysis, Research and Test List

2026-12-01. Input: the author's design input `docs/specs/design-inputs/2026-12-01-context-compaction-spine-refold-ace.md` (not part of the spec). The T24 order is unchanged (T24-S → Gate G → T24-6); this document is a read-only analysis, changing neither code nor spec. Numbers come from sections 1 and 2 of `offline-compaction-report.md` and the script in section 2 of this document; research conclusions cite their sources.

## 1. Which part of the design each of Task 5–7 tests

| Analysis | Which assumption of the design it tests | Basis | What it cannot answer |
|---|---|---|---|
| Task 5 `duplicate_outputs` | Section 3 "replace duplicate tool outputs with references" (ReFold dedup): there is enough duplicate material to be worth doing | **By content hash**: only tool outputs whose full text as seen by the model (shown) is identical count as duplicates, not by path (a file read again after a change has different content). Savings = tokens of the later copy − tokens of the reference placeholder, split by Task 4 type; "same path, different content" is for reference only | Partial overlap (different line ranges of the same file) is not counted; mercor's terminal echo includes prompts and full-screen redraws, so exact hashing underestimates |
| Task 5 `lookbacks` | Section 3 `read_history`: how often the agent looks back at earlier content, to estimate how often a retrieval tool would be called | Later steps quote long strings from earlier outputs (errors, paths, line numbers, Review Focus 3) or re-read the same content; output a distribution by lookback distance (how many steps apart), for conversion to different fold positions | Only an upper-bound proxy for "demand": the real call rate depends on whether the model uses the tool (measured in T28) |
| Task 6 `attribute` | The upper bound of benefit behind section 1.1 "a long task will certainly go through multiple compactions": how many failures relate to an overlong context | Each failed trajectory gets only one category (window overflow → timeout → late degradation → other), with 5 sampled for the author to check | Cannot show how many tasks compaction would rescue |
| Task 7 `fold_loss_eval` | Section 2 Spine folding: after folding at certain positions, whether the folded-away content is still used later (i.e. what `memory` needs to carry at close) | **It tests "what is lost by folding at these positions", not Spine itself**: B's phases are inferred from bash commands and are not the same as the branch boundaries declared by the agent itself at Spine runtime. The boundary rule can be swapped; small frozen sample + sha256 | How the agent actually opens and closes branches and how well memory is written can only be learned from real runs (section 4) |

## 2. The design and existing data: what is supported and what conflicts

### Supported by data

- **Dedup and "file reading" are the right targets.** 43.1% of tool output tokens come from reading files (131k group, n=8,602 steps), search 15.7%, editing only 1.5% (report section 2). How much dedup saves awaits Task 5; ReFold paper appendix E (Qwen3.6-27B, Verified) with dedup alone reduces tokens per task by 33%.
- **The low-cost part of "keep the details of the active task" holds**: the modification phase accounts for only 1.5% of tool tokens, so changing code itself is cheap.
- **"Fallback for overlong logs" already has limits at the tool layer**: our bash output is truncated at 30,000 characters (`packages/engine-runner/src/tools/bash.ts:10`), read at 2,000 lines / 50KB (`read.ts:6-7`). open-athena's single tool output has p95 about 1.45k tokens and max about 10.7k (truncated at 10k characters). "A log of tens of thousands of lines" is truncated before entering the context, and most of the fallback's "programmatic extraction, externalization" is already handled by the tool limits.
- **3.15.11's "task progress" corresponds naturally to Spine's task tree**: Spine's open/close records are a structured source of task progress.

### Conflicts with data

1. **"This is a long task, and the whole process will certainly go through multiple context compactions" does not hold on Verified.** In open-athena's 131k group (498 trajectories, with returned thinking removed) the final context p50/p95/max = 36,935 / 81,218 / 128,312, **none exceeds 131,072**; our window is 262,144. By threshold (the script for this section is at the end):

   | Trigger threshold | Trajectories that would trigger | Requests above the threshold | Share of all input tokens in these requests |
   |---|---|---|---|
   | 32,768 | 291 / 498 | 30.8% | 58.5% |
   | 49,152 | 145 / 498 | 12.9% | 31.6% |
   | 65,536 | 63 / 498 | 5.1% | 15.2% |
   | 98,304 | 10 / 498 | 0.5% | 2.1% |

   That is, on dev-v1 (a Verified subset), compaction triggered by exceeding the budget does not happen for most tasks; T28 on dev-v1 **cannot measure the effect of compaction on success rate**, only cost; to see the effect requires long tasks (mercor TB2.1: 69/267 trajectories >65k, 36 >131k; the Spine paper also uses long-horizon benchmarks like SWE-Milestone and ProgramBench).
2. **"Fold by task state, not by age" does not match the actual shape of the work well.** With phases inferred from bash, segment length p50 = 1 step, phase switches per trajectory p50 = 26, and "modify → localize → verify" occurs 774 times (Task 4 implementation notes). Real repairs are not the tidy four segments of design section 1.3 but repeatedly interleaved. Inferred phases ≠ branches declared by the agent, but this shows: if the agent opens fine-grained branches, the open/close overhead is large; if coarse, the localization phase (61.5% of tool tokens) stays the "active branch" for a long time, Spine cannot fold it, and the pressure falls back on the fallback strategy.
3. **The prefix-cache constraint does not exist on our current model service, but will exist after deployment.** Bailian does not support context caching for `qwen3.6-35b-a3b` (section 3.3), and `cacheRead` was 0 for all 93 calls of our real run. So **every resend is currently billed at full price**, earlier folding saves more money, and the cache is not a constraint; but under 018's enterprise server deployment (self-hosted inference service, e.g. vLLM's prefix cache) the cache will take effect, and only then do ReFold's "batched rewriting" (move the boundary forward once every 3 steps, hit rate 87% vs 51% for rewriting every step) and Spine's "replace only the suffix after the active branch" matter. The design should write this as a "constraint dependent on deployment form" and make the trigger mode configurable.

## 3. Research

### 3.1 Spine's Pi package

- The paper says `pi install npm:@spinejit/pi-spinejit`; repository https://github.com/GhabiX/spine-plugin, **license Apache-2.0** (not MIT), last push 2026-11-28; latest npm 0.1.8 (2026-11-24).
- Interface: tools `spine_open`, `spine_close` (parameter `memory`), `spine_next` (`closed_memory`, `next_summary`, closes the current one and opens a sibling), `spine_spawn` (`packages/sdk/src/host/tools.ts`, `packages/sdk/src/protocol.ts:154-155`). **Every close folds**; the paper has no "fold only when over budget". The three prompt sentences quoted in the design are not in the paper; they come from `[prompt].jit` in the repository's `packages/sdk/spine.toml`, with identical text.
- Integration: it is a **pi-coding-agent extension** (`registerTool`, the `context` hook replacing messages wholesale, `before_agent_start` appending to the system prompt, `session_before_compact` taking over compaction, heavy use of `ctx.sessionManager`); peerDependencies require `@earendil-works/pi-coding-agent: "*"`; the core is a 1.27MB Rust-compiled WASM.
- Compatibility: the symbols it references all exist in the type declarations of the local pi-coding-agent 1.5.1, and the repository's CI matrix also includes 1.5.1 (run results not checked). **But we do not use pi-coding-agent's Harness and SessionManager** (018 decision 6), so it cannot be plugged in directly; `spine-sdk` itself does not depend on pi, but the host protocol (archiving, ownership declarations, compaction barriers) is heavy, and the core is a WASM black box.
- **Assessment: implement it ourselves**, with semantics and prompts referencing `spine.toml` (borrowed prompts must keep the Apache-2.0 attribution and license notice). Three tools + replacing closed branches with memory in pi-agent-core's `transformContext` (`dist/agent.d.ts`, `dist/types.d.ts:188`), changing only the suffix; roughly a few hundred lines of TS plus tests.
- The paper's evaluation: on Pi with Qwen 3.8 27B (local vLLM), SWE-Milestone 8/98 → 14/98, ProgramBench average pass rate 56.28% → 58.71%; **protocol compliance rate not reported** (the closest is that 72.6% of requests are in branches of depth > 1, and after 223 of 224 closes the input became shorter); no measured cache hit rate.

### 3.2 Key points of the ReFold paper (corrections to the design)

- ReFold's fold range is **decided by the model** (each step outputs `STALE`), and the program only accepts indices within the last k steps; the one-line annotation is assembled by the program (no model call). The design's "no longer need the model to judge the fold range" borrows only its referencing and retrieval; this should be stated.
- Retrieval: the model issues `restore <step>` (as a bash command, intercepted by the harness), and the original text is **appended to the end of the context, without changing the prefix**.
- Dedup: by full-text comparison (the paper does not mention hashing, equivalent to a content hash), **keeping the first occurrence and replacing later ones**, with a stub carrying the path and line range. This is consistent with the author's "by content hash, not by path", and since only newly appended content changes, it naturally does not break the prefix cache.
- Caching is an explicit constraint: the boundary moves forward once every k=3 steps; hit rate 51% for rewriting every step, 87% batched, 84% without compaction; estimated cost reduction 18–45%.
- Models include **Qwen3.6-35B-A3B** (vLLM), benchmarks include Verified, Pro, TB 2.1 with 50 tasks each; restore call frequency not reported; code "will release", no repository yet.

### 3.3 Bailian caching and our event records

- Bailian has implicit caching (automatic, hits billed at about 20% of the input price) and explicit caching (`cache_control: {"type":"ephemeral"}`, write 125%, hit 10%, valid for 5 minutes), minimum 1024 tokens (https://help.aliyun.com/zh/model-studio/context-cache , page update date empty).
- **`qwen3.6-35b-a3b` is not in the supported list, and the "context cache" column of the capability table on its model page says "not supported"** (https://help.aliyun.com/zh/model-studio/qwen3-6-35b-a3b). Unit prices: input 1.8 yuan / million tokens, output 10.8 yuan / million tokens.
- Our events have cache fields: the usage in `packages/engine-protocol/src/agent-events.ts:31` includes `cacheRead` and `cacheWrite`, mapped by pi-ai from `prompt_tokens_details.cached_tokens` (pi-ai `openai-completions.js:1161`). Under our compat configuration pi-ai sends neither `cache_control` nor `prompt_cache_key`. Measured: `cacheRead` is 0 for all 93 calls of `eval/traces/2026-11-28-astropy-13579-qwen3.6-cap100`, consistent with "model not supported".
- Inference: running T28 on Bailian, all cost differences are at full price; switching to qwen3.6-plus/flash for caching would no longer be the same model agreed in 020.

## 4. Points that can only be verified by real runs (T28 test list)

| # | To test | How to measure | Depends on |
|---|---|---|---|
| 1 | **Spine protocol compliance rate** | Share of substantive tool calls that fall inside an open branch; share of branches closed normally (vs still open at the end / force-closed by the harness); branch depth and open/close count per trajectory; format error rate of the new tools | Record open/close in events |
| 2 | **Whether memory at close carries the key information used later** | Use Task 7's reference detection: of the strings in a folded branch that are referenced later, how many appear in memory; for those that do not, check whether they are retrieved via read_history; where semantic judgment is needed use an LLM judge, calibrated first with Cohen's κ against manual labels | Task 7 detector |
| 3 | **Actual read_history call rate** | Calls per task, whether retrieved content is used afterward (precision), count of "needed but not retrieved" (re-running a command to reproduce folded content); compare with Task 5's upper bound on lookback demand | — |
| 4 | **Ablation order** | Baseline (T24-S: core + full tool set, no compaction) → +dedup → +Spine folding → +ReFold retrieval → +ACE (ACE not in T24). Pair each step task by task (McNemar / paired bootstrap, report Δ and CI), comparing flip counts with the T24-S noise floor | T24-S noise floor sets the repetition count |
| 5 | **Whether compaction actually happens** | Trigger count and fold count per task; report success rate stratified by "triggered or not". On dev-v1 most tasks may not trigger (section 2), so the effect must be measured on long tasks (hard-v1 candidates or long-horizon benchmarks; changing the task set requires changing the spec first) | Task set decision |
| 6 | **Cost and overhead** | Input / output tokens per task, cost at 1.8 / 10.8 yuan; tokens and turns added by the branch tools and memory themselves; after deploying to self-hosted inference, measure the cache hit rate (`cacheRead`) | — |
| 7 | **ACE (later)** | The playbook can only learn from the accumulation segment (dev), frozen on the held-out / test segment; nothing from the test segment enters the Reflector / Curator input. T30's experience experiment set in tasks.md (django tasks split by time into accumulation / test segments) already has the same isolation rule and can be reused directly | T30 |

## 5. Comments on the design itself (stated plainly)

1. **The premise of section 1.1 should change.** "Will certainly go through multiple compactions" does not hold on Verified + a 262k window (table in section 2). Suggest changing it to "long-horizon tasks trigger multiple compactions; on short tasks compaction mainly affects cost", and stating explicitly which tasks T28 uses to measure the effect. Otherwise "no difference" on dev-v1 will be misread as the design being ineffective.
2. **Spine folding on every close contradicts the design philosophy of "first try to keep things complete".** Section 2 says "keep the details of the ongoing task as much as possible, first try to keep them complete", while the Spine paper folds on every close. On Bailian (no cache, full price) earlier folding saves more money, but loses information earlier. Suggest making the trigger mode a configuration (fold on every close / fold only when over budget), decided by ablation item 4, not fixed up front in the design.
3. **This and the current spec 3.15.11 are two approaches, and a decision record is needed.** 3.15.11's MVP is "do not send thinking back + mask old tool outputs by age (the placeholder states how to read again) + keep task progress", with #17's parameters `maskThresholdTokens`, `keepRecentToolResults`. The design says "unlike keeping the most recent N turns", which changes 3.15.11's core rule. Suggestion: masking + dedup as the first step of T24-6 (corresponding to the design's fallback layer, and the first rung of the ablation), Spine folding as the next rung; before adoption, write a decision record per the change process in section 4.
4. **Protocol compliance of a small model is the biggest risk, and the paper does not report it.** The Spine paper reports neither the share of work inside branches nor the normal close rate, and the Qwen result comes from a 27B dense model (8/98 → 14/98, small sample). Our 35B-A3B has only about 3B active parameters, and open-athena already has 141 malformed calls (131k group). Adding 3–4 tools that must be called correctly may first bring format errors and branches left unclosed. Suggest running a small protocol compliance probe before T24-6 (a few tasks, looking only at item 1 of section 4).
5. **Record IDs need a source.** `read_history(record_ids)` depends on "every message has a record ID". Per the design, session files are written by the backend, and what the runner side can reliably get is the event's `seq`. The contract needs to define which ID references use and how the runner retrieves the original text without depending on the backend.
6. **ACE is not a new component; it must land on one of the two existing paths.** The spec already distinguishes: long-term memory is online and takes effect automatically (009, 3.15.12); self-improvement is offline and human-reviewed (013, 3.17.1), and T30's Trace2Skill also takes this path. ACE's Curator changes the playbook online and automatically, belonging to the long-term memory path, and must pass 3.15.10's poisoning tests; only going through review counts as self-improvement in 013's sense. The design's claim that it "can count as RSI" first needs to state which path it takes, per the project's own definitions.
7. **Public repository reminder.** The archived original text had one piece of personal information, which the author asked to delete on 2026-12-01; it has been deleted.

## 6. Unverified

- Whether the Spine package's CI passes on pi 1.5.1; the full extension text; whether type signatures match.
- ReFold's restore call frequency and code repository.
- The update dates of the two Bailian documentation pages (field empty); explicit caching not measured with real requests.
- open-athena's mini-swe-agent differs from our engine; the threshold table in section 2 only shows "the context scale of this kind of task", not our engine's actual trigger rate.

Computation of the threshold table in section 2 (read-only):

```bash
python3 -I - <<'EOF'
import sys; sys.path.insert(0, "scripts/offline-compaction")
import growth
series, _ = growth.load_oa(growth.OA_DIR / "131k-16k-no-summary.jsonl")
steps = [x for s in series for x in s]; tot = sum(x["prompt_no_reasoning"] for x in steps)
for t in (32768, 49152, 65536, 98304):
    over = [x["prompt_no_reasoning"] for x in steps if x["prompt_no_reasoning"] > t]
    print(t, sum(any(x["prompt_no_reasoning"] > t for x in s) for s in series), len(over) / len(steps), sum(over) / tot)
EOF
```
