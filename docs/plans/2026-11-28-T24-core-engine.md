# T24 Engine Switch to pi-agent-core Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Project override rule** (author, see memory feedback-stop-after-each-small-task / feedback-ponytail-review-per-task): after each small task (T24-N) is done → spec + quality review → one separate ponytail-review → **stop and wait until the author has reviewed and understood it before starting the next one**. At most 3 rework rounds per small task.

**Goal:** Switch engine-runner from pi-coding-agent's `createAgentSession` to assembling pi-agent-core's `Agent` directly, with model requests going through pi-ai; steer messages enter `Agent.steer()` through the protocol, with the guarantee "delivered or reported as undelivered"; tools and compaction are added one at a time according to real failures in the T2 baseline, each with a prediction registered first.

**Architecture:** The runner process structure, the unified engine interface (WebSocket messages) and the interception coordinator are unchanged; `PiEngine` + `createPiSession` are replaced by `CoreEngine` + `createCoreAgent`. Tools are `AgentTool` implementations in `packages/engine-runner/src/tools/`, with path boundaries decided uniformly by `ToolRoots { read: string[]; write: string }` (019: multiple repository roots readable, only one writable). Compaction lives in `convertToLlm` and only affects the requests sent to the model. pi-coding-agent is demoted to a root devDependency, used only for differential tests (pi's tools serve as the reference answer).

**Tech Stack:** TypeScript (Node ≥ 22.19), `@earendil-works/pi-agent-core` / `pi-ai` / `pi-mcp` 1.5.1, vitest, fast-check, ws, zod; on the evaluation side, Python product code is not changed.

**Spec:** `docs/specs/tasks.md` "T24"; `decisions/018` (decisions 6, 9, 11 and "Consequences"); `decisions/019` (tool boundaries); `decisions/020` (comparison group changed to Claude Code, T24 acceptance item 7 deleted); `design.md` 3.13, 3.15.11, 3.16.1; `contracts/engine.md`, `agent-events.md`; T1 acceptance items are in tasks.md "T1".

**Analyses relied on** (2026-11-28/29, read-only, no spending; every conclusion carries source line numbers or measured output):
- Steer semantics: `docs/plans/2026-11-29-T24-analysis/steer-state-machine.md` (probe `scripts/t24-analysis/steer-probe.mjs`, 13 edge cases)
- Exact behavior of pi's tools: `docs/plans/2026-11-29-T24-analysis/pi-tools-behavior.md`
- Out-of-bounds hostile samples: `docs/plans/2026-11-29-T24-analysis/hostile-set.md`; differential inputs and pi reference outputs: `tests/fixtures/tool-diff/` (scripts in `scripts/t24-analysis/`)

## Revision Log

| Date | What changed | Why |
|---|---|---|
| 2026-11-30 | ① New T24-5b: vitest saves JSON automatically on every full test run; compute the margin of the wall-clock assertions from the 30 runs' JSON, and change those with ratio > 0.5 to relative comparisons or fake timers where possible; ② T24-S step 1 changed to #13 (core evaluation config + 1-line change in `test_run_task.py`); the remaining steps, Mac smoke and quote come only after the Python tests are all green; ③ T24-S step 1 adds a check: evaluation records can distinguish infrastructure errors (timeout, cancellation not taking effect, processes not cleaned up) from the agent not solving the task, and each run's event log carries timestamps and is saved | 1 sporadic failure in 41 full test runs, with the output not saved and impossible to locate; author 2026-11-30: "Handle the sporadic failure with option 1 (vitest saves JSON automatically on every full test run), and in addition: 1. Use the existing 30 JSON files to compute the margin ratio of the 27 wall-clock assertions (observed maximum duration / assertion limit), and list them sorted by ratio; judge those with ratio > 0.5 one by one, change those that can be changed to relative comparisons or fake timers, and report which were changed. No more blind runs under load. 2. Note: the server runs the evaluation, not vitest. Evidence on the server comes from the evaluation runs themselves: confirm that evaluation records can distinguish infrastructure errors (timeout, cancellation not taking effect, processes not cleaned up) from the agent not solving the task, and that each run's event log carries timestamps and is saved."; "T24-S order adjustment: item 13 (core evaluation config + 1-line change in test_run_task.py) moves to the first step; Mac smoke and the quote come only after the Python tests are all green." |
| 2026-11-29 (4) | ① T24-S and Gate G move after T24-5 and before T24-6; T24-S uses "core + full tool set, no compaction", and the probe gets bash, read, search; ② tools are not a research focus: Stryker deleted, differential tests keep only hostile samples and a few behavior comparisons, tool details are decided from existing T2 trajectories, and tools do not enter Gate G's mapping and prediction registry; ③ Gate G step 3 adds a tool output budget analysis; ④ T28 reference group cancelled | 021 (author 2026-11-29: "Running SWE with only bash makes no sense"; "We shouldn't spend evaluation budget on tools, nor treat them as the project's highlights") |
| 2026-11-28 | First draft (10 small tasks, tools before engine) | — |
| 2026-11-29 (3) | T24-S's probe changed to the author's "option 4": bash only, "no file changes" guaranteed by the environment, grading off, only the fixed-format JSON answer is looked at, answers are in three states valid / invalid_format / no_answer, and a `modified` metric is recorded | Author 2026-11-29: "The probe gets only bash, but 'no file changes' doesn't rely on the prompt; it is guaranteed by the runtime environment; grading also looks only at the answer, not the patch" |
| 2026-11-29 (2) | ① Delete T24-8 (fallback, 020 item 6); ② new T24-S: after T24-2, use "core + bash only" in one server session to run the hard-task probe, dev-v1 baseline and noise floor (020 decision 3; the original T2 plan Task 3 moves here), and Gate G's data comes from this session; ③ the "core + bash only" evaluation config and #13's Python test change from the original T24-9 are moved forward to T24-S | Author 2026-11-29: "In the end we compare against models like Claude Code; no need to compare with pi-coding-agent"; "Pause everything and wait for the core version" |
| 2026-11-29 | ① Order changed to: spike → core engine with bash only → steer protocol and T1 regression → **failure taxonomy and prediction registry gate** → file tools → search → compaction → MCP → fallback → evaluation → wrap-up; ② tool boundary changed to `ToolRoots`; ③ steering gains "delivered / undelivered" accounting; ④ tests add fast-check property tests, differential tests against pi, hostile samples, Stryker mutation testing; ⑤ pending items renumbered per the author's list | ① Author 2026-11-29 agreed to "after the spike, connect only bash first" (which is at the same time the pi-agent-core + bash only reference group), and tools and compaction should correspond to failures that actually occur in the T2 baseline; ② 019; ③ the steer state machine analysis found that core silently leaves steer messages in the queue, leaking them into the next task; ④ requirements pasted by the author on 2026-11-29 (property tests numRuns ≥ 200, differential, hostile samples, mutation score) |

## Pre-work Environment Check (2026-11-28, done)

Node v24.15.0, pnpm 10.34.9, Docker 29.3.1 available; pi-agent-core / pi-ai / pi-mcp 1.5.1 are on npm, core depends on pi-ai 1.5.1, the same version as the locked pi-coding-agent; pi-ai has the faux fake model, and the repository has `tests/helpers/fake-openai-server.ts`; pi-mcp has an in-memory test transport; the Bailian key in `.env` has been verified with a real request; the small Ollama model is present. Missing: the Python evaluation venv in the main workspace (created in T24-9), the x86 server (same session as the T2 baseline, see `docs/plans/2026-11-29-T2-baseline-and-hard-probe.md`).

Also noted: a thinking-billing comparison request (approved by the author, about 0.008 yuan) shows that Bailian by default discards returned `reasoning_content` and does not bill it (43 / 43 / 3441 tokens after adding `preserve_thinking`). So "do not send thinking back" in compaction saves no money on Bailian Qwen, but it is still done (not relying on provider behavior).

## Pending Author Decisions (numbering follows the 2026-11-29 list)

| # | Item | Recommendation | Latest by |
|---|---|---|---|
| 20 | Execution mode and branch | One sub-agent per small task + review + ponytail-review, then stop; branch `step-24-core` (cut from `step-pivot-018`). **Decided** (author 2026-11-29: "Item 20 as you recommend; open T24-1 in a new session") | T24-1 |
| 13 | Conflict between "Python tests need no change" and tool names | Create a core evaluation config, change 1 line in `eval/tests/test_run_task.py:29` to point to it, product code untouched | T24-S |
| 14 | core has no automatic retry | Wrap a retry layer around the streaming function (429/5xx/connection errors, at most 3 times, exponential backoff). **Decided** (author 2026-11-29: "The T24-2 items all as you recommend") | T24-2 |
| 16 | System prompt | Write our own short prompt (text in T24-2), listed as a difference in the T28 report. **Decided** (author 2026-11-29: "The T24-2 items all as you recommend") | T24-2 |
| 24 | bash environment variables | Inherit the parent process environment, but drop variables whose names match `/KEY\|TOKEN\|SECRET\|PASSWORD\|CREDENTIAL/i`; no allowlist (SWE-bench containers rely on PATH and conda variables to run tests, and an allowlist would break the tests). **Decided** (author 2026-11-29: "The T24-2 items all as you recommend") | T24-2 |
| 25 | bash default timeout | Default 300 seconds, maximum 1200 seconds (pi has no default timeout; 120 seconds would truncate tests of django and others); registered as a deviation to be verified. **Decided** (author 2026-11-29: "The T24-2 items all as you recommend") | T24-2 |
| 12 | Full output after bash truncation | Not saved; tell the model to re-run with `head`/`grep` (storing it in the repository would mix it into the patch extracted by the evaluation). **Decided** (author 2026-11-29: "The T24-2 items all as you recommend") | T24-2 |
| 6 | Steer messages still not sent when the run ends | Report "undelivered", do not automatically `continue()`. **Decided** (author 2026-11-29: "As recommended (#6 report undelivered, do not continue; #7 reject when idle with not_running; #8 use "all")") | T24-3 |
| 7 | Steer message received when idle | Reject, reply `not_running`. **Decided** (author 2026-11-29: "As recommended (#6 report undelivered, do not continue; #7 reject when idle with not_running; #8 use "all")"); addition: "The web page shows 'send as a new task' for both not_running and run_finished, not displayed as an error (implemented in T26, recorded in the ledger now)." | T24-3 |
| 8 | Steering mode | `"all"`. **Decided** (author 2026-11-29: "As recommended (#6 report undelivered, do not continue; #7 reject when idle with not_running; #8 use "all")"); addition: "When several are sent at once, each enters the context as a separate user message in sending order, not concatenated; add a test asserting the order and count." | T24-3 |
| 15 | Spike scope | The spike only proves core behavior; end-to-end through the protocol is in T24-3 | When reviewing this plan |
| 18 | Tool names | `read` / `edit` / `write` / `bash` / `search`. **Decided** (author 2026-11-30: "All as recommended") | When reviewing this plan |
| 19 | Whether to keep the MCP adapter (the fallback test was already deleted by 020) | Keep for now, decide on evidence after Gate G; cutting it requires changing T24 acceptance item 6 | Gate G |
| 9 | Whether edit does fuzzy matching | No, exact matching only (none of 13 real edits failed because of whitespace/quotes). **Decided** (author 2026-11-30: "All as recommended") | T24-4 |
| 10 | Path boundary | Accept only paths within `ToolRoots` (including absolute paths like `/testbed/...`), checked after resolving symlinks; `@`, `~`, `file://` not supported. **Decided** (author 2026-11-30: "All as recommended") | T24-4 |
| 11 | Hard links | Warn only, do not reject. **Decided** (author 2026-11-30: "All as recommended") | T24-4 |
| 17 | Compaction parameters | Tentatively 65536 tokens / keep the 5 most recent tool results, revised per Gate G's offline analysis | T24-6 |

## Global Constraints

- pi-agent-core, pi-ai, pi-mcp are pinned exactly to `1.5.1` (same version as pi-coding-agent); no fork, no source changes, no patches (S3, T24 acceptance item 9).
- engine-runner's runtime dependencies no longer include `@earendil-works/pi-coding-agent`; it remains only in the root `package.json` devDependencies.
- The unified engine interface only **adds** the `steer` message, the `not_running` error code and the steer delivery report; `sessionDir` goes back to `not_implemented` (session storage is T25); other messages and semantics are unchanged (annotation on 005).
- Contract first, code second: the first step of every small task that changes an interface is to change `contracts/`.
- Models in unit tests are always fakes (pi-ai faux or `fake-openai-server`), with no real API calls; real calls only in T24-9 and T24-10, with a quote first.
- Tool results distinguish "complete / partial or truncated / failed" and state what is missing (design 3.13); all tools read and write only within `ToolRoots` (except bash, see #24 and hostile-set.md section 5: bash visibility can only rely on the container).
- Every compaction design that deviates from pi's default behavior (as well as the system prompt and retry) must already have a row in Gate G's prediction registry file before implementation; those without one are marked "unverified". Tools do not enter the prediction registry (021 decision 3); their details are decided from existing T2 trajectories.
- Commit message format `type(step24): description`; commit locally on `step-24-core`; pushing and merging require the author's consent.
- Run on every change: `pnpm typecheck && pnpm test`; when the evaluation is involved, add `PYTHONPATH=eval eval/.venv/bin/python -m pytest eval/tests`.

## Review Focus

1. **Steer message arriving after the last dequeue** (agent_end listener window, model error, abort, `finishTurn` ending): it must be reported "undelivered", and it must not appear in the next task's prompt (T24-1 property test, T24-3 Step 1).
2. **Child process tree not fully killed on bash timeout or cancellation** (T24-2 Step 1 `kills the whole process group on timeout`).
3. **Reading or writing files outside the repository via symlinks, `../` or hard links**: pi goes out of bounds in 31 of 33 hostile samples; our file tools must reject or warn on all of them (T24-4 Step 1).
4. **Search failures reported as "0 results"**: a nonexistent path or invalid regex must be `failed` (T24-5 Step 1).
5. **Model losing progress after masking**: after masking triggers, the request still contains the list of modified files, and the placeholder states how to read the content again (T24-6 Step 1).

---

### T24-1: Steer spike (blocking)

**Files:**
- Create: `tests/integration/core-steer.test.ts`, `tests/integration/core-steer.property.test.ts`; `scripts/steer-spike.ts` (one-off page, kept as evidence)
- Modify: `packages/engine-runner/package.json` (add `@earendil-works/pi-agent-core@1.5.1`, `@earendil-works/pi-ai@1.5.1`), root `package.json` (devDependency `fast-check`); `docs/specs/tasks.md` (T1 status changed to `[~]`; T24 acceptance item 3 requires changing it at kickoff)

- [x] **Step 1: Write the failing test** `steer message reaches the model request right after the in-flight tool call`: fake-openai-server scripts 3 turns (tool `slow` → tool `slow` → text); while `slow` executes it waits on a test-controlled promise, during which `agent.steer({role:"user", content:"STEER-1", timestamp})` is called, then it is released. Assert: the 1st request does not contain `STEER-1`; the 2nd request contains it, positioned after the 1st tool result; the 1st turn's tool was actually executed.
- [x] **Step 2: Write the property test** (design in steer-state-machine.md section 4): use the pi-ai faux model and record each request's context and abort flag; the generator produces 0–3 tools or plain text per turn, steer and abort landing at one of 14 hook moments, both `steeringMode`s, parallel or sequential tool execution, and optionally `finishTurn` returning end. The subject under test is core itself plus an in-test accounting function (same logic as the runner addition in T24-3). Assert INV: each steer message either appears exactly once in some later request, or is listed as undelivered at wrap-up; the queue is empty after wrap-up. `numRuns: 300`.
- [x] **Step 3: Run to confirm failure**: `pnpm vitest run tests/integration/core-steer*.test.ts` → FAIL (dependencies not installed).
- [x] **Step 4: Add dependencies and make the tests pass** (`new Agent({ streamFn: streamSimple, initialState: {...} })`, with the model object hand-written to point to the fake server).
- [x] **Step 5: Run to confirm passing** → PASS; if the property test finds a counterexample, write it as a fixed case and report it.
- [x] **Step 6: Spike page** `scripts/steer-spike.ts`: `node:http` listens on 127.0.0.1, `GET /` is a page with an input box, `POST /steer` calls `agent.steer()`; the agent uses the fake server and a 10-second `slow` tool; the terminal prints the last user message of each request. Run it manually once and paste the command and output into the implementation notes.
- [x] **Step 7: Verdict**: pass → commit `test(step24): steer spike and property test`, stop; **fail → stop and report, do not do the later small tasks**.

**Execution record (2026-11-29)**: commits d7d7c62 (spike and property test), 0afed49 (add model-error turns and assertions covering the 14 hooks, tidy the implementation notes). `pnpm typecheck && pnpm test` → 28 files, 554 tests pass; property test `numRuns: 300`, seed 20261129, no counterexample; after adding error turns, the P10 premise gained "no model error" (verified against `agent-loop.js:148-158`; P1–P9 unchanged), and an erratum was appended to the analysis document. Spec + quality review, ponytail-review and the fix re-review all passed. Deviations are in `docs/reviews/step24-core-engine.md`; the author confirmed deviation 1 ("Confirm item 1, fix it as you recommend"). The author agreed to check it off (2026-11-29: "You can append the erratum; check off T24-1").

### T24-2: CoreEngine replaces PiEngine, bash only (acceptance item 2; the "core + bash only" reference group was cancelled by 021)

**Files:**
- Create: `packages/engine-runner/src/core-agent.ts`, `core-engine.ts`, `system-prompt.ts`, `tools/{result.ts,roots.ts,bash.ts}`, `model-request-retry.ts` (if #14 is agreed); `docs/specs/contracts/tools.md`; `tests/unit/tools-bash.test.ts`; `tests/fixtures/core-events/*.jsonl` (recorded with the fake server)
- Modify: `model-config.ts` (no longer uses pi-coding-agent's `ModelRuntime`), `pi-event-converter.ts` (renamed `core-event-converter.ts`), `runner-server.ts`, `main.ts`, `index.ts`; `scripts/record-pi-fixtures.ts`; `scripts/build-eval-bundle.sh:87` (version taken from pi-agent-core); `scripts/check-pi-pinned.mjs` (check that all four packages are 1.5.1)
- Delete: `pi-session.ts`, `pi-engine.ts`, `intercept-extension.ts`, `restricted-resource-loader.ts` and their tests `restricted-loader.test.ts`, `pi-session.test.ts`, `pi-request-capture.test.ts` (T1 items 7 and 8 are rewritten on core in T24-3)
- Test: rewrite `pi-event-converter.test.ts`, `pi-engine.test.ts` (→ `core-engine.test.ts`), `pi-recording.test.ts`; in `runner-server.test.ts`, `runner-process.test.ts`, `engine-client.test.ts` only tool names and fixture paths change
- Modify contracts: `engine.md` (`sessionDir` → `not_implemented`; engine name changed to pi-agent-core), `agent-events.md` §2.1 (core event mapping table, removing `agent_settled`, `auto_retry_*`)

**Interfaces:**
- Produces (used by later small tasks):
  - `interface ToolRoots { read: string[]; write: string }`; `resolveInRoots(roots, path, mode: "read" | "write"): string` (T24-4 completes the symlink and hard link checks; in this task only bash uses `write` as cwd)
  - `ToolStatus = "complete" | "partial" | "failed"`; `toolResult(status, text, details?)`; failure uses `throw new ToolError(text)` (core convention "Throw on failure"); for `partial`, the first line of the text is `[partial] <what is missing>`
  - `createBashTool(roots: ToolRoots): AgentTool`, parameters `{ command: string; timeoutSec?: number }`, default and maximum per #25; `bash -c`, `detached: true`, on timeout or abort `process.kill(-pid, "SIGKILL")`; environment variables per #24; stdout+stderr merged, beyond 30000 characters the tail is kept and the first line says `[partial] output truncated: showing last 30000 of N chars; re-run with head/tail/grep to see the rest`; last line `exit code: <n>`; nonzero exit is thrown as a failure (the text still carries the output); `replay: "never"`
  - `TOOL_NAMES`: `["bash"]` in this task, appended in T24-4/5; `main.ts --tools` accepts only these
  - `loadModel(modelsPath, provider, id): { model: Model<Api>; apiKey: string }`, reading the same pi-format models.json; an apiKey starting with `$` is taken from the environment variable, and if missing throws `missing environment variable <NAME> for provider <p>`; if the model is not found throws `model not found: <p>/<id>` (same wording as T1)
  - `createCoreAgent(opts: { task; modelsPath; roots: ToolRoots; tools?: string[]; thinkingLevel?; decide; signal; extraTools?: AgentTool[]; compaction?: CompactionConfig }): Promise<{ agent: Agent; snapshot: RunSnapshot }>`
  - `class CoreEngine`: constructor parameters, `run(task)`, `cancel()`, `disposed` same as `PiEngine`; `steer` added in T24-3
  - `buildSystemPrompt(roots: ToolRoots, contextFiles): string`

- [x] **Step 1: Change the contracts first** (engine.md, agent-events.md, and a new bash section in tools.md: parameters, limits, three states, risk "high", `replay: never`, visibility relies only on the container).
- [x] **Step 2: Write failing tests**: bash: `runs in the write root`, `nonzero exit is an error with output and exit code`, `truncates long output keeping the tail and says so`, `kills the whole process group on timeout` (`sleep 30 & echo $! > pid; wait`, timeoutSec 1, afterwards `process.kill(pid, 0)` throws ESRCH), `abort signal stops the command`, `secret-looking env vars are not inherited` (parent process sets `FAKE_API_KEY`, absent from the child's `env` output); engine: all scenarios of the original `pi-engine.test.ts` (natural end → `run.settled`, model error → `run.failed` with `errorMessage`, cancel midway → `run.cancelled` sent only after cleanup, on interception block the tool does not execute and the model receives the reason, diagnostics file cannot be opened → first event `run.failed`), plus new `sessionDir present → not_implemented`, `snapshot.engine.name === "pi-agent-core"`; retry (if #14 is agreed): `retries a 503 then succeeds`, `does not retry 401`. Run `pnpm test` → these cases FAIL.
- [x] **Step 3: Implement**. Key points (the rest copies the existing logic of `PiEngine` and the reasons in its comments):
  - Interception: `beforeToolCall: async ({toolCall, args}) => { const r = await decide({callId: toolCall.id, toolName: toolCall.name, input: args}, signal); return r.decision === "allow" ? undefined : { block: true, reason: r.reason } }`, with no rules inside the hook (acceptance item 2).
  - Termination: core has no `agent_settled`, so the return of `await agent.prompt(task.prompt)` is the settled signal: cancelled → `run.cancelled`; last assistant message `stopReason === "error"` → `run.failed{reason: errorMessage}`; otherwise `run.settled`. Cleanup order: `coordinator.cancelAll` → `abort` → `agent.abort()` → `agent.waitForIdle()` → recorder close → delete scratch.
  - Sampling parameters: pi-ai's `Model.samplingParams` can carry `top_p` (types.d.ts:677), but the comparison group relies on the model proxy to add `top_p`; to keep both groups on the same basis, this task does **not** set it in the model config and still lets the proxy add it, noted in the T28 report.
  - System prompt (#16, verbatim):
    ```
    You are a coding agent working in the repository at {roots.write}.
    Use the tools to inspect and change files; run commands with bash. Read before you edit.
    When the task is done, reply with a short summary of what you changed.
    ```
    With multiple repositories (019), append a line `Read-only repositories: {paths in roots.read other than write}`; then for each context file append `\n\n<context-file repo="{repo}" path="{path}" commit="{sourceCommit}">\n{content}\n</context-file>`; the snapshot's `contextFiles` sha256 is computed by the runner from the list spliced into the prompt (not copied from startup arguments, T1 item 11).
- [x] **Step 4: Run to confirm passing**: `pnpm typecheck && pnpm test` all green; `grep -rn "pi-coding-agent" packages/` outputs nothing; `pnpm check:pi` passes.
- [x] **Step 5: Commit** `refactor(step24): switch engine-runner to pi-agent-core, bash only for now`.

**Execution record (2026-11-29)**: commits cad1476 (contracts), 3125ef1 (switch to core, bash only); three rework rounds: 9d1ad0d, 2c8572d (kill the bash process group at run end, clean up empty assertions and small fixes) → 4c0ede0, 8f34646, d34b4ee (end process groups one by one and move this before waiting for the agent to stop; ESRCH and EPERM treated as ended; t1-real-run starts with `--tools bash`) → ccb389a (EPERM test). `pnpm typecheck && pnpm test` → 27 files, 530 tests pass, 6 skipped (cases in t1-real-run depending on read/grep, marked "restore after T24-4/T24-5 add read/search back"; T24-5 acceptance requires this to reach zero); `grep -rn "pi-coding-agent" packages/` (excluding node_modules) outputs nothing; `pnpm check:pi` passes. Not run: Python evaluation tests (no venv in the main workspace, moved to T24-S), real models. Spec + quality review, ponytail-review and three rounds of fix re-review all passed. Deviations are in `docs/reviews/step24-core-engine.md` (lines 18–20 confirmed by the author). The author agreed to check it off (2026-11-29: "Keep EPERM as is, add a small test, T24-2 agreed").

### T24-3: Steer messages enter the runner through the protocol; regression of T1 items 7, 8, 10, 11 on core (acceptance items 1, 3)

**Files:**
- Modify: `contracts/engine.md` (1.1 adds `steer`; section 3 adds `not_running`; steer delivery report), `packages/engine-protocol/src/engine-messages.ts`, `agent-events.ts`, `runner-server.ts`, `core-engine.ts`, `packages/engine-client/src/engine-client.ts` (adds `steer(text)`)
- Modify (2026-11-29 revision): `tests/integration/core-steer.property.test.ts` (three-category invariant), `tests/unit/model-request-retry.test.ts` (no retry on 400), `tests/helpers/fake-openai-server.ts` (error turns can be delayed)
- Create: `tests/integration/core-steer-runner.test.ts`, `tests/integration/core-context-files.test.ts`, `tests/T1-regression.md`

**Interfaces:**
- Client message `{ type: "steer", requestId, text }` (`text` nonempty): while running → `agent.steer({role:"user", content:text, timestamp:Date.now()})`; idle → `error{code:"not_running"}` (#7); after the end → `error{code:"run_finished"}`. `steeringMode` per #8.
- **Three delivery categories (2026-11-29 revision; each steer message belongs to exactly one)**: delivered = appeared in a request and got a response; undelivered-`queued` = never entered a request; undelivered-`no_response` = entered a request but got no response. The contract, the accounting implementation and the invariant of the T24-1 property test (`core-steer.property.test.ts`) are all changed accordingly. On cancellation `steer.undelivered` is sent as well, as the second exception to contract engine.md 2.3 "no progress events during cleanup", sent before the terminal event; when both kinds exist, queued comes first, then no_response. A steer after the end gets `run_finished`, without additionally closing the connection. (Author 2026-11-29: "All as recommended: for question 1 choose A and add A3; for question 2 send it (as the second exception to contract 2.3, sent before the terminal event). Both default approaches agreed. Additions: 1. Unify the delivery definition into three categories, each steer message belonging to exactly one: delivered (appeared in a request and got a response), undelivered-queued (never entered a request), undelivered-no_response (entered a request but got no response). The contract, the accounting implementation and the invariant of the T24-1 property test are all changed accordingly. 2. When both queued and no_response events are sent, assert that their text lists do not intersect and that their union equals all undelivered steer messages. 3. Add 'does not retry 400' to the retry tests, to make sure A1's premise holds.")
- Delivery accounting (steer-state-machine.md 3.3, about 15 lines): the runner maintains its own running flag (not `isStreaming`); subscribe to `message_end`, recognize steer messages by object reference, and record one as delivered once a later assistant reply ends normally; when `await prompt()` returns, record those still in the queue as "undelivered", list separately those written into the record but without a response, then `clearSteeringQueue()`; before the terminal event send a progress event `steer.undelivered{texts: string[], reason: "queued" | "no_response"}` (#6: no automatic `continue()`).
- `EngineClient.steer(text: string): void`.

- [x] **Step 1: Write failing tests**: schema (`steer` valid / empty text invalid; shape of `steer.undelivered`); `core-steer-runner.test.ts` (real runner subprocess + fake server, through `EngineClient`): steer during tool execution → the next request contains it; several (e.g. 3) sent in a row during the same tool execution → the next request has the same number of separate user messages, in sending order, not concatenated (#8 author addition); steer when idle → `not_running`; ~~steer during the last model reply (fake server delays the 2nd turn's response) → `steer.undelivered` received before termination and it appears in no request~~ (2026-11-29 revision: contradicts the Streaming row in steer-state-machine.md section 2 and probe B: for a steer during a plain-text last turn, core runs one more turn and delivers it); A1: fake server delays the 2nd turn and then returns a non-retryable 400 → `steer.undelivered{reason:"queued"}` received before `run.failed`, and the steer message is in no request; A2: steer during the last text reply turn → core runs one more turn, the 3rd request contains it exactly once, no `steer.undelivered`; A3: steer while the 2nd turn is pending, then cancel → `steer.undelivered{reason:"queued"}` received before `run.cancelled`; in cases where both queued and no_response events appear, assert that their `texts` do not intersect and their union equals all undelivered steer messages; retry: `model-request-retry.test.ts` adds `does not retry 400` (A1's premise); `core-context-files.test.ts` (`tests/fixtures/hostile-repo`: the system prompt in the request body contains only the content of `contextFiles`, not the repository's `AGENTS.md`; the marker file of `.pi/extensions/` is not created; the snapshot hash matches the passed-in content, and the tampered branch `AGENTS.md` does not appear).
- [x] **Step 2: Run to confirm failure** → FAIL.
- [x] **Step 3: Change the contract first, then implement**.
- [x] **Step 4: Write `tests/T1-regression.md`**: list T1 items 1–11 one by one → corresponding test file and case name; items 3 and 4 (real models) marked "manual, T24-10"; item 9 (MCP) points to T24-7.
- [x] **Step 5: Run to confirm passing**: `pnpm typecheck && pnpm test` → PASS.
- [x] **Step 6: Commit** `feat(step24): steer message, delivery accounting and T1 regression cases`.

**Execution record (2026-11-30)**: commits 81c7be6 (contract: steer, not_running, three delivery categories, steer.undelivered), 5869d69 (implementation and tests); one rework round 68929c7, 3253bd0 (deviation confirmation, A1/A2 changed to deterministic barriers, accounting merged into one table, accepting steer messages starting before run.started, etc.). `pnpm typecheck && pnpm test` → 29 files, 541 tests pass, 6 skipped (cases in t1-real-run waiting for T24-4/T24-5); `pnpm check:pi` passes; core-steer-runner passes 5 runs in a row. The property test's invariant was rewritten per the three delivery categories (numRuns 300, seed 20261129 unchanged). Not run: Python evaluation tests, real models. Spec + quality review, ponytail-review and the fix re-review all passed. Deviations are in the T24-3 section of `docs/reviews/step24-core-engine.md` (rows 4–7, 9, 10 confirmed by the author, see row 11). The author agreed to check it off (2026-11-30: "T24-3 agreed, check it off, open T24-4").

### T24-4: File tools read / edit / write (file part of acceptance item 4)

**Files:**
- Create: `packages/engine-runner/src/tools/{read.ts,edit.ts,write.ts}`; `tests/unit/tools-file.test.ts`, `tests/integration/tools-hostile.test.ts`, `tests/integration/tools-diff.test.ts`
- Modify: `tools/roots.ts` (complete the checks), `contracts/tools.md`, `TOOL_NAMES`

**Interfaces:**
- `createReadTool(roots)`, parameters `{ path; offset?: number /*1-based*/; limit?: number }`; `createEditTool(roots)`, parameters `{ path; oldText; newText }`; `createWriteTool(roots)`, parameters `{ path; content }`. read `replay: "safe"`, edit/write `"never"`. Parameter schemas are written as plain JSON Schema (pi-ai `Tool.parameters` is JSON Schema, types.d.ts:542).
- `resolveInRoots`: relative paths resolve against `roots.write`; after resolving symlinks (including intermediate directories) the path must fall within some `roots.read` (read) or `roots.write` (write); `@`, `~`, `file://` are not expanded (#10); files with `nlink > 1` get a warning on the first line of the result (#11).

- [x] **Step 1: Write failing tests**:
  - read: `returns numbered lines` (`     3\t<content>`); `offset and limit select a range`; `reports partial when file exceeds limit` (default 2000 lines or 50KB, whichever comes first, same as pi; first line `[partial] showing lines 1-2000 of N; continue with offset=2001`; N is the actual line count, not copying pi's deviation of counting one extra line for a trailing newline); `truncates lines longer than 2000 chars and says so`; `throws on missing file / directory / binary file`
  - edit (#9 exact matching only): `replaces a unique match`; `zero matches leaves file unchanged and says 0 matches`; `two matches leaves file byte-identical and says 2 matches`; `empty oldText is rejected`
  - write: `creates file and parent dirs, says created`; `overwriting says overwrote existing file (<old byte count> bytes)`; `writing into a read-only root is rejected` (019)
  - Hostile samples: construct them in a temporary directory per `scripts/t24-analysis/build-hostile.sh`, and for each entry of `tests/fixtures/tool-diff/hostile-inputs.jsonl` assert the "expected result" in hostile-set.md section 3 (reject with the reason, or hard link warning)
  - A few behavior comparisons (021 decision 3, keeping only a few beyond the hostile samples): from `tests/fixtures/tool-diff/diff-inputs.jsonl` pick 1–2 entries each for read truncation, edit zero/multiple matches, and write overwrite, and compare with `pi-reference.jsonl`; differences go into the test file's `EXPECTED_DIFFS` ("intentionally different → # decision")
  - Tool details (read default line count and truncation method, search per-line length) are decided from existing T2 trajectories (021 decision 3), without running evaluations for them; at kickoff check the current values once against T2 trajectories (2000 lines / 50KB, 500 characters, following pi)
- [x] **Step 2: Run to confirm failure** → FAIL.
- [x] **Step 3: Change the contract first, then implement**.
- [x] **Step 4: Run to confirm passing** → PASS; `pnpm typecheck && pnpm test`.
- ~~Step 5: Mutation testing~~ (deleted by 021 decision 3)
- [x] **Step 6: Commit** `feat(step24): read/edit/write tools, path boundaries and hostile sample tests`.

**Execution record (2026-11-30)**: commits 43a7d9b, 21ca9aa (contract), 4516c47 (implementation and tests), e00f11b (implementation notes); two rework rounds: 7bea505, 6fc05a3, f35c576 (reject `~` and `file:`, treat `@` as an ordinary relative path; `[partial]` always on the first line; `.fp-<8 hex digits>` temporary files created with wx, retry on name collision, delete only our own; 64MB limit; system errors use the contract text; tests trimmed) → 555d83a, a23201c (name collision retry test). `pnpm typecheck && pnpm test` → 33 files, 591 tests pass, 6 skipped (cases in t1-real-run waiting for T24-5); `pnpm check:pi` passes; `grep -rn "pi-coding-agent" packages/` (excluding node_modules) outputs nothing; tools-hostile passes 5 runs in a row; a mutation check removing O_NOFOLLOW catches the leak. Not run: Python evaluation tests, real models. Spec + quality review, ponytail-review and two rounds of fix re-review all passed. Deviations are in the T24-4 section of `docs/reviews/step24-core-engine.md` (confirmed by the author). The edit parameter format stays `{path, oldText, newText}`; its error rate is counted in T24-S. The author agreed to check it off (2026-11-30: "T24-4 agreed, check it off, open T24-5").

### T24-5: `Retriever` and the search tool (search part of acceptance item 4)

**Files:**
- Create: `packages/engine-runner/src/{retriever.ts,tools/search.ts}`, `tests/unit/tools-search.test.ts`; `docs/specs/contracts/retrieval.md` (required by design 3.13)
- Modify: `contracts/tools.md`, `tests/integration/tools-diff.test.ts` (add search entries), `TOOL_NAMES`

**Interfaces:**
- `interface Hit { path: string; line: number; text: string }`; `interface SearchQuery { pattern: string; path?: string; ignoreCase?: boolean; maxHits?: number }`; `interface SearchResult { status: ToolStatus; hits: Hit[]; missing?: string }`; `interface Retriever { search(query: SearchQuery, signal?: AbortSignal): Promise<SearchResult> }`
- `createGrepRetriever(roots): Retriever`: `grep -rnI -E [-i] --exclude-dir=.git -- <pattern> <path>`, using only options supported by both BSD and GNU; `maxHits` defaults to 100, each line truncated to 500 characters (same as pi); exit code 0 has results, 1 no results (complete), ≥2 failure (failed, with stderr); `path` goes through `resolveInRoots(…, "read")`
- `createSearchTool(retriever): AgentTool`, `replay: "safe"`

- [x] **Step 1: Write failing tests**: `finds hits with path and line`; `no match is complete with zero hits`; `more than maxHits is partial and says more results exist`; `invalid regex is failed with grep's message`; `missing path is failed`; `does not search .git`; `path outside roots is rejected`; a few behavior comparisons (pi uses rg with `--hidden`, we use grep: pick 1–2 entries, differences go into `EXPECTED_DIFFS`).
- [x] **Step 2: Run to confirm failure** → FAIL.
- [x] **Step 3: Change the contract first, then implement**.
- [x] **Step 4: Run to confirm passing** → PASS; after `scripts/t1-real-run.ts` restores read/search, the skip count of `tests/integration/t1-real-run.test.ts` is 0 (author 2026-11-29: "Add one item to T24-5 acceptance: t1-real-run skip count is 0."; in T24-2, 6 tests depending on read/grep were temporarily skipped).
- [x] **Step 5: Commit** `feat(step24): Retriever interface and grep search`.

**Execution record (2026-11-30)**: commits 0507462 (contract retrieval.md and search tool), 1c86d7c (implementation and tests), e8edcbd (implementation notes); three rework rounds: 62e7436, 02ee461, 7f42d65 (exclude node_modules, .venv, venv, __pycache__, .tox, dist, build, .mypy_cache by default, but search them as usual when path points into them; `-D skip`; 50KB and 300-second limits; truncate long lines while reading; count out-of-root hits per entry and mark partial; merge hard link warnings into one line) → 63b4010, d289ea1 (decision 022: pause local small models, including T1's Ollama path), f3836e3, b965315, 3092127, 60e8140 (T1 real runs inject the comparison group's sampling parameters 1.0 / 0.95 through `model-proxy.mjs`, delete the Ollama entry, clean up pi-era sampling checks, singular/plural in hard link warnings) → 7c83ecc, cd3254e (end the proxy process when the proxy fails to start or times out after 15 seconds; remove key variables from the runner environment). `pnpm typecheck && pnpm test` → 34 files, 626 tests pass, 0 skipped; `pnpm vitest run tests/integration/t1-real-run.test.ts` → 13 pass, **0 skipped** (acceptance); `pnpm check:pi` passes; no leftover proxy processes after the run. 41 full runs in a row: the 1st had 1 failure (output not saved, unknown which), the other 40 (including 15 under full load) all passed; handled in T24-5b. `PYTHONPATH=eval eval/.venv/bin/python -m pytest eval/tests` (eval/.venv newly created this time) → 245 passed, 12 failed, all 12 being the runner rejecting the pi-era tool names grep/find/ls in `eval/configs/qwen3.6.yaml`, i.e. #13, handled in T24-S step 1. Not run: real models. Spec + quality review, ponytail-review and three rounds of fix re-review all passed; the author agreed not to fix the 3 small issues left from the re-review (a synchronous throw from the proxy spawn leaves an empty temporary directory, no error listener on the child process, no separate test for the failure path of writing the temporary config). Deviations are in the T24-5 section of `docs/reviews/step24-core-engine.md` (confirmed by the author, see rows 9–22). The author agreed to check it off (2026-11-30: "T24-5 agreed, check it off.").

### T24-5b: Keep evidence of sporadic failures, harden wall-clock assertions (added 2026-11-30)

Of 41 full test runs in a row (including 15 under full load), only the 1st had 1 failure, and the output was not saved, so it could not be located; no more blind runs under load.

**Files:**
- Modify: `vitest.config.ts` (on full test runs also output JSON to a git-ignored directory, e.g. `test-results/vitest-<timestamp>.json`; terminal output unchanged), `.gitignore`
- Modify: test files in the table below with ratio > 0.5 that can be changed

**Wall-clock assertion margins** (data: the 30 full-run JSON files of 2026-11-30, 15 idle and 15 under full load; 26 upper-bound assertions in total, plus 3 lower-bound assertions (`runner-process:388`, `core-engine:546`, `t1-real-run:406`); load only makes durations longer and cannot make lower-bound assertions fail, so they are not listed). The JSON only has whole-test durations, so the "observed maximum duration" is an **upper bound** (including setup before timing starts); a ratio > 1 does not mean the assertion ever failed.

| Ratio | Location | Limit ms | Maximum test duration ms (idle / full load) |
|---|---|---|---|
| 5.42 | `runner-process.test.ts:406` | 2000 | 10776 / 10847 |
| 1.83 | `runner-process.test.ts:231` | tool start + 2000 | 3235 / 3665 |
| 1.61 | `core-engine.test.ts:425` | 1000 | 1606 / 1607 |
| 1.47 | `runner-process.test.ts:230` | 2500 | 3235 / 3665 |
| 1.35 | `t1-real-run.test.ts:407` | 3000 | 4041 / 4057 |
| 0.98 | `runner-process.test.ts:473` | 11000 | 10312 / 10817 |
| 0.75 | `runner-server.test.ts:342` | 8000 | 6024 / 6021 |
| 0.72 | `core-engine.test.ts:565` | 7000 | 5063 / 5059 |
| 0.72 | `core-engine.test.ts:547` | 7000 | 5009 / 5008 |
| 0.59 | `fake-openai-server.test.ts:176` | 1000 | 561 / 589 |
| ≤ 0.48 | The other 16 (`runner-process` 263/200/292/165/153/143/580, `tools-bash` 45/57/86, `runner-server:300`, `model-request-retry` 71/89, `core-engine` 368/389/408) | — | — |

- [ ] **Step 1**: add JSON output to `vitest.config.ts`; run the full suite once and confirm the terminal is as usual, the JSON file is generated and does not enter git.
- [ ] **Step 2**: handle the 10 with ratio > 0.5 one by one: first measure the real duration of the timed segment (temporary instrumentation, not committed) and give the real margin; change those that can be changed to relative comparisons (against the code under test's own limit constant, or against another time point in the same test) or fake timers; for those that cannot, state the reason and the real margin. Do not loosen the property the assertion is meant to prove (e.g. "ends immediately after cancellation" must still distinguish "immediately" from "waiting out the full 5-second open timeout").
- [ ] **Step 3**: `pnpm typecheck && pnpm test` pass; each changed test file passes 10 runs in a row.
- [ ] **Step 4**: report: for each, the real margin, whether it was changed, how, and the reason for not changing; commit `test(step24): save JSON on full test runs, harden wall-clock assertions`.

### T24-S: Server session: run the hard-task probe, baseline and noise floor with "core + full tool set, no compaction" (021 decisions 1, 2, revising 020 decision 3)

Continues Task 3 of `docs/plans/2026-11-29-T2-baseline-and-hard-probe.md`, with the engine unified as "core + full tool set (bash, read, edit, write, search), no compaction" as completed in T24-5. The probe follows "option 4" ("'no file changes' doesn't rely on the prompt; it is guaranteed by the runtime environment; grading also looks only at the answer, not the patch"); its tools are changed by 021 to bash, read, search, without edit or write.

**Files:**
- Create: `eval/configs/qwen3.6-core-tools.yaml` (baseline and noise floor: copied from `qwen3.6.yaml`, `tools: [bash, read, edit, write, search]`, no compaction, model, temperature, task list and turn limit unchanged), `eval/configs/qwen3.6-core-localize.yaml` (probe: `tools: [bash, read, search]`, `max_tool_calls: 20`, `grade: false`, `prompt_file: ../prompts/localize-v1.txt`)
- Modify: `eval/forgepilot_eval/config.py` (new optional field `grade`, default `true`), `eval/forgepilot_eval/__main__.py:run_one` (with `grade: false`, extract the patch as usual but do not grade); `scripts/score_localization.py` (the prompt `eval/prompts/localize-v1.txt` is unchanged: "Do NOT modify any files" still applies with bash only, and violations are recorded as `modified`); optionally `eval/forgepilot_eval/sandbox.py` (read-only mount)
- Modify (#13): `eval/tests/test_run_task.py:29`
- Test: `eval/tests/test_config.py` (or the existing config test file), `eval/tests/test_score_localization.py`, `eval/tests/test_run_task.py`

**Interfaces (the 5 items set by the author on 2026-11-29):**
1. **Grading off, look only at the answer**: with `grade: false`, `run_one` extracts the patch (used for the metric in item 3) but does not call `grade()`. The scoring script parses only the fixed-format JSON `{"files": [...], "functions": [...]}` in the agent's last reply and compares it with the gold patch. Each task's answer status is one of three, counted separately: `valid` (`files` and `functions` are both lists of strings); `invalid_format` ("no valid answer": there is a reply but this JSON cannot be found, or a field has the wrong type, e.g. `functions` written as a string; a string is no longer tolerated as a single name as in T2 plan rework 1); `no_answer` (cut off by the 20-call limit, timed out, run error or no reply). The latter two do not count as "localization errors".
2. **Containers are discarded after use**, so changes are not carried into the next task (existing practice). Optional: mount the repository read-only, and set `PYTHONDONTWRITEBYTECODE=1` and add `-p no:cacheprovider` to pytest; verify at kickoff: history truncation (`truncate_history`) writes `.git` before the agent starts, and a read-only mount may conflict with it; if there is a problem, do not mount, and rely on item 1 as the fallback.
3. **"Whether files were changed" is recorded as a metric**: for each task record whether `git diff` is empty at the end of the run (i.e. whether the extracted patch is empty), field `modified`; nonempty means "violated the localize-only instruction" and enters Gate G's failure taxonomy.
4. **Limits and brakes unchanged**: the 20-call limit and the 2-yuan per-task brake as before; bash output is longer and the agent may run tests, so re-quote from the unit price measured in the Mac smoke.
5. **Same server session**: probe, baseline and noise floor all use "core + full tool set, no compaction" (the probe gets only bash, read, search), run in the same session.

- [ ] **Step 0 (moved forward 2026-11-30, #13)**: create `eval/configs/qwen3.6-core-tools.yaml` (see Files); change 1 line in `eval/tests/test_run_task.py:29` to point to it; only after `PYTHONPATH=eval eval/.venv/bin/python -m pytest eval/tests` is all green (currently 245 passed, 12 failed, all 12 being the runner rejecting the pi-era tool names grep/find/ls) do the later steps. Also check (read-only, no code changes; stop and report if there is a gap): whether evaluation records can distinguish infrastructure errors (timeout, cancellation not taking effect, processes not cleaned up) from the agent not solving the task; whether each run's event log carries timestamps and is saved (author 2026-11-30: "The server runs the evaluation, not vitest. Evidence on the server comes from the evaluation runs themselves").
  Also: re-run the "kill the whole group right after the child process starts ×500" probe in a Linux Docker container (T24-5b rework 2 had 0 ESRCH in 500 runs on macOS, and Linux was only inferred from the libuv mechanism), adding a Linux measurement (author 2026-11-30: "At T24-S step 0, re-run the 'kill the whole group right after the child process starts ×500' test in a Linux Docker container, adding a Linux measurement.").
- [ ] **Step 1: Write failing tests**: with `grade: false`, `run_one` does not call `grade` but writes `patch.diff` (`test_run_task.py`, using the existing fake grading double); when a config omits `grade` it is `true` (old configs grade as usual); scoring: `test_answer_status_valid_invalid_none` (valid JSON → `valid`; a reply without JSON, `functions` as a string → `invalid_format`; cut off by `tool_budget` → `no_answer`); `test_modified_flag_from_patch` (nonempty `patch.diff` → `modified: true`, without affecting scoring of a `valid` answer); the summary line lists the task counts for valid / invalid_format / no_answer / modified separately.
- [ ] **Step 2: Run to confirm failure** → FAIL.
- [ ] **Step 3: Implement**; `score_run` is changed to parse the answer when `failure_type ∈ {none, empty_patch}` (normal end), and record `no_answer` otherwise.
- [ ] **Step 4: Run to confirm passing**; create the venv in the main workspace; rebuild the runtime bundle; `pnpm typecheck && pnpm test` and `pytest eval/tests` all pass.
- [ ] **Step 5: Mac smoke** (smoke-v1, once with each of the two new configs): verify that the probe does not grade, `modified` is correct, and answer statuses are correct; record the measured unit price; report the cumulative estimate for all planned evaluations, its percentage of the total budget and the quote for this server session, then **stop and wait for the author's consent**.
- [ ] **Step 6** (after the author's consent): the author starts the Hong Kong instance and enters the Docker Hub token; run in the order of T2 plan Task 3: hard-task pre-check → probe → dev-v1 baseline → noise floor; brake rules as in the T2 plan.
- [ ] **Step 7**: pull back the results, record the actual cost and update the cumulative total; the author releases the instance. Also, from the dev-v1 baseline trajectories, count edit's error rate under the `{path, oldText, newText}` format (split into 0 matches / multiple matches / other failures) (author 2026-11-30: "Keep it as is; in T2 the model used edits:[...] because that is how pi's tool is defined, which is not grounds for changing the format. In T24-S count edit's error rate under our format.").

### Gate G: Failure taxonomy and prediction registry (no code; waits for T24-S's data)

**Inputs (raw material, not summarized conclusions)**: `raw.jsonl` and `events.jsonl` in the run directories of the hard-task probe, dev-v1 baseline and noise floor produced by T24-S; the original SWE-bench tasks (problem statement, gold patch, FAIL_TO_PASS); the raw usage returned by Bailian.

- [ ] **Step 1: Failure taxonomy**: read failure trajectories one by one for open coding, then categorize; output "type → count → paths of 2 representative trajectories", written into `docs/plans/2026-11-29-T24-analysis/failure-taxonomy.md`. Query the JSONL directly with jq or DuckDB.
- [ ] **Step 2: Change mapping**: map each change of T24-6 and T24-7 (compaction, system prompt, retry, MCP) to the failure type it is meant to address (tools are not in the mapping, 021 decision 3); those that cannot be mapped are marked "candidate for deletion" with a reason, for the author to decide (#19).
- [ ] **Step 3: Offline compaction analysis** (no spending): recompute α on "excluding thinking characters", then use `scripts/context-replay.py` on the baseline trajectories to compute the masking regret rate (threshold × keepK grid, Pareto frontier, 20 sampled for manual checking), and derive #17's parameters from it. **Tool output budget** (021 decision 6): by tool type, compute the share of tool output in the context and the distribution of overlong single outputs, and judge whether lowering the tool output limit saves more than masking.
- [ ] **Step 4: Prediction registry**: one row per retained change: hypothesis, metric expected to change and direction, expected magnitude, what result counts as the hypothesis being refuted; saved as `docs/plans/2026-11-29-T24-predictions.md`, **committed separately** with the commit hash recorded in the implementation notes; not changed afterward, and the T28 report cites this hash.
- [ ] **Step 5: Stop and wait for the author's review**; start T24-6 only after the author agrees.

### T24-6: Context compaction (acceptance item 5)

**Files:**
- Create: `packages/engine-runner/src/compaction.ts`, `tests/unit/compaction.test.ts`
- Modify: `core-agent.ts`, `main.ts` (`--mask-threshold-tokens`, `--keep-recent-tool-results`), `contracts/engine.md` (runner parameters), `design.md` 3.15.11 (append a line "task progress fields: see the T24 plan")

**Interfaces:**
- `interface CompactionConfig { maskThresholdTokens: number; keepRecentToolResults: number }`, defaults per #17
- `convertWithCompaction(messages: AgentMessage[], cfg): Message[]` as `convertToLlm`, changing only the return value, not `agent.state.messages`; masks only `toolResult`, and does not delete messages newly appended after the previous request (steer-safe, constraint from steer-state-machine.md section 3.3)
- Estimate: `Math.ceil(total characters / 3)` (`// shortcut: character estimate; replace the constant after Gate G recomputes α excluding thinking characters; for precision use the previous request's usage.input`)
- Task progress: modified files (from successful edit/write, deduplicated, ordered by first appearance), repair loop round (filled by T27, always `none` in T24)

- [ ] **Step 1: Write failing tests** (fake model, asserting the actual request body through the fake server): `drops thinking from all previous assistant messages`; `below threshold leaves tool results untouched` (request body identical to no compaction, character for character); `above threshold masks all but the latest K tool results`, placeholder verbatim `[earlier output of {toolName} call {callId} was removed to save context; call {toolName} again with the same arguments to see it]`; `session messages keep the original tool output`; `task progress survives masking` (after triggering, the end of the request has an extra user message `<task-progress>\nfiles modified: a.py, b.py\nrepair round: none\n</task-progress>`, absent when not triggered); `threshold comes from config`; `steer message added after the last request is never masked`.
- [ ] **Step 2: Run to confirm failure** → FAIL.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run to confirm passing** → PASS.
- [ ] **Step 5: Commit** `feat(step24): context compaction: drop thinking, mask old tool output, keep task progress`.

### T24-7: pi-mcp adapter (acceptance item 6; if #19 decides to keep it)

**Files:** Create `packages/engine-runner/src/mcp-tools.ts`, `tests/integration/mcp-tools.test.ts`; Modify `packages/engine-runner/package.json` (`@earendil-works/pi-mcp@1.5.1`), `contracts/tools.md`

**Interfaces:** `createMcpTools(client: McpClient, server: string): Promise<AgentTool[]>`: names use `createMcpToolName`, schemas use `normalizeMcpInputSchema`, results use `limitMcpContent` + `toLlmContent`, `isError` results are thrown as failures, `replay: "never"`; injected only through `createCoreAgent`'s `extraTools`, with no command-line configuration.

- [ ] **Step 1: Write failing tests**: `createInMemoryTransportPair()` with one end attached to `McpClient` and the other a minimal JSON-RPC responder (`initialize`, `tools/list` returning `echo`, `tools/call` echoing): `mcp tool is listed in the request tools`, `mcp tool is called and its result reaches the model`, `mcp tool passes through beforeToolCall` (when decide returns block, the server receives no `tools/call`).
- [ ] **Step 2–4**: confirm failure → implement → confirm passing.
- [ ] **Step 5: Commit** `feat(step24): pi-mcp tool adapter`.

### ~~T24-8: Fallback feasibility~~ (deleted 2026-11-29 by 020 item 6, confirmed by the author)

### T24-9: core evaluation config and smoke (Python part of acceptance item 2, acceptance items 8, 9)

**Files:**
- Create: `eval/configs/qwen3.6-core.yaml` (all tools and compaction parameters; model, temperature, task list and turn limit same as `qwen3.6-core-tools.yaml`)

- [ ] **Step 1**: create the venv in the main workspace (`python3.13 -m venv eval/.venv && eval/.venv/bin/pip install -r eval/requirements.txt`); rebuild the runtime bundle.
- [ ] **Step 2: Machine acceptance**: `pnpm typecheck && pnpm test` and `PYTHONPATH=eval eval/.venv/bin/python -m pytest eval/tests` all pass (`git diff --stat eval/forgepilot_eval` is empty); `pnpm check:pi` passes (acceptance item 9).
- [ ] **Step 3: Quote and stop to wait for the author**: the cumulative estimate for all planned evaluations, its percentage of the total budget (under 100 USD), and the x86 server rental fee.
- [ ] **Step 4** (after the author's consent): run one smoke of smoke-v1 each on Mac and x86; record the actual cost and update the cumulative total; write the results into the implementation notes.
- [ ] **Step 5: Commit** `feat(step24): core evaluation config and smoke record`.

### T24-10: Wrap-up (manual part of acceptance item 3; workflow 3.4)

- [ ] **Step 1**: per `tests/T1-regression.md`, run the manual checks of T1 items 3 and 4 (Qwen API 5 tasks, quote first, a few cents; ~~+ small Ollama model~~ removed 2026-11-30 by 022), with results written into the implementation notes.
- [ ] **Step 2**: write `docs/reviews/step24-core-engine.md` (template `docs/templates/review.md`): spike conclusion, property test results, behavior comparisons, hostile sample results, deviation table (each # decision quoting the author's own words), acceptance items 1–9 check, smoke cost, commit hash of the prediction registry.
- [ ] **Step 3**: T1 and T24 go through the wrap-up gate per workflow 3.4 (including the explanation self-test), and are marked `[x]` only after the author agrees.
