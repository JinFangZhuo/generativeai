# Contract: Engine messages and lifecycle (engine)

> Responsibility: all JSON-over-WebSocket messages between the caller and the runner, the task lifecycle, and error and timeout semantics. No internal implementation.

- **Provider**: `packages/engine-protocol` (schemas and parsers); the runner service (T1-9A) implements the server-side semantics
- **Callers**: TS client (T1-9B); Python client (T2); direct policy connection (T3); resume (T5)
- **Related design**: design.md engine layer; see `agent-events.md` for event types (not repeated here)

## 1. Interface

Each message is one JSON text frame, containing a `type` discriminator field with the same name as the message. Unless otherwise stated, all string fields must be non-empty (whitespace-only also counts as empty); exception: `ContextFile.content` may be an empty string (the file exists but is empty). **Unknown fields are ignored**: no error, and they do not appear in the parse result. Fields marked `input` must have the key present, and the value may be any JSON (including `null`). The event `at` is a UTC ISO time ending in `Z` (`z.string().datetime()`). The validation implementation is `packages/engine-protocol/src/engine-messages.ts`; `parseClientMessage(raw)` / `parseRunnerMessage(raw)` return `{ok:true, message}` or `{ok:false, error}` and **do not throw** (invalid JSON also returns `ok:false`). Messages of one direction are rejected by the parser of the other direction.

### 1.1 caller -> runner (`ClientMessage`)

| type | Fields | Notes |
|---|---|---|
| `start_task` | `requestId, sessionId, prompt: string`; `model: {provider, id}`; `contextFiles: ContextFile[]` (required, may be empty); `interceptMode: "callback" \| "policy"`; `resume?: {sessionFileRef}`; `sessionDir?: string` (from T24-2 on returns `not_implemented`, see 2.1) | Start a task |
| `intercept_decision` | `requestId, callId` + `Decision` | Answers `intercept_request` |
| `confirm_response` | `requestId, confirmId` + `Confirmation` | Answers `confirm_request` |
| `cancel` | `requestId` | Cancel the task |
| `steer` | `requestId, text: string` | Steer: while running, hand a user message to the engine, which enters the context before the next model request, see 2.5 (T24-3) |

### 1.2 runner -> caller (`RunnerMessage`)

| type | Fields | Notes |
|---|---|---|
| `accepted` | `requestId, sessionId` | Used only for start confirmation; `requestId` echoes that of `start_task` |
| `event` | `event: SequencedEvent` | Event, see `agent-events.md`; `sessionId` is non-empty, `seq` is a positive integer, `at` is a UTC ISO time ending in Z |
| `intercept_request` | `ToolRequest` (without `requestId`) | Only for `interceptMode: "callback"`, at most one waiting at a time |
| `confirm_request` | `ConfirmRequest` (without `requestId`) | Sent after the decision is `confirm` |
| `error` | `requestId?: string; code; message` | Protocol error, see Section 3; `requestId` echoes that of the client message that caused the error, and may be absent when it cannot be parsed |

### 1.3 Helper types (no message `type`)

| Type | Fields and rules |
|---|---|
| `ContextFile` | `repo, path, content, sourceCommit`. `repo` is a stable id and contains no `/`; `path` must be a canonical relative path: does not start with `/`, has no backslash, no NUL, no drive-letter prefix (`C:`), and has no `""`, `.`, `..` segments (i.e. `./a`, `a//b`, `a/`, `a/../b` are rejected). Paths are not URL-decoded, and `%2e%2e` is treated literally. The same `(repo, path)` must not be duplicated; the same path under different repos is valid (same-named files across multiple repositories) |
| `ToolRequest` | `callId, toolName: string; input: unknown` |
| `Decision` | `{decision:"allow"}` or `{decision:"block"\|"confirm", reason}`, with `reason` non-empty |
| `ConfirmRequest` | `confirmId, callId, toolName, reason: string; input: unknown` |
| `Confirmation` | `approved: boolean; by: string; reason?: string`. `by` is required; when `approved:false`, `reason` is required and non-empty |

`InterceptDecision` and `ConfirmResponse` are the corresponding full message types; `ToolRequest` and `ConfirmRequest` are the payloads with the message `type` removed.

### 1.4 requestId and pairing rules

- `requestId` exists only in caller -> runner messages (`start_task`, `intercept_decision`, `confirm_response`, `cancel`, `steer`); it is an id the caller gives to **this message**, unique within a connection.
- The runner echoes it in `accepted` and in any `error` about that message. For example, a late decision gets `stale_response`, whose `requestId` is the id of that late decision itself.
- Decisions are paired with requests by `callId`; confirmations are paired with requests by `confirmId`. `ProtocolError` carries no separate `callId`/`confirmId`.
- The actual behavior of the runner echoing `requestId` is implemented and tested by T1-9A; this contract's schema tests only validate message shapes.

## 2. Behavioral conventions

### 2.1 Lifecycle

One runner process corresponds to one client and one successfully started task. States: `idle -> running -> stopping -> finished`.

- A second connection is rejected. Each of the five problems starts a new runner.
- After a start is accepted, the runner first sends `accepted`, then events.
- **First-event rule**: the first event after `accepted` is `run.started` or `run.failed`. When the loader or session creation fails, only a `run.failed` with a reason is published (no `run.started`); clients must not assume the first event is always `run.started`. Failure to open the diagnostic file (`--record-pi-events`) is likewise a startup failure: before creating the engine (pi-agent-core's `Agent`) the runner waits for the result of opening the file, for at most 5 seconds; if opening fails or times out, only a `run.failed` with a reason is published (no `run.started`), no session is created, no tool is executed, and the exit code is 0 if cleanup succeeds. If a cancel is received during the wait, the wait ends immediately and the run wraps up as `run.cancelled` (at that point the open has not completed and has not failed either, so the exception in 2.3 "if startup fails afterwards, change to `run.failed`" does not apply). When the open hangs (for example a FIFO with no reader), the stuck system call may prevent the runner from exiting on its own, and the launcher force-kills it at the stop deadline (see "Process exit" in Section 3) (author decision 2026-11-25, Task 11 overall review M3).
- On receiving `start_task` while `running`: returns `already_running` (carrying that start's own `requestId`), without affecting the original task.
- No reuse after `finished`: any `start_task` returns `run_finished` and closes the connection.
- Rejections before a valid start (invalid message, `not_implemented`) keep `idle`, and the client can correct and retry.
- `interceptMode: "policy"` and `resume` return `not_implemented` in T1, and no session is created and no tool executed. (Implemented by the Python client in T2, direct policy connection in T3, resume in T5.)
- A `start_task` with `sessionDir` likewise returns `not_implemented` from T24-2 on (session storage becomes in-house, implemented in T25).

### 2.2 Interception and confirmation

- In `callback` mode, each tool about to execute first sends `intercept_request` and waits for `intercept_decision`, 30 seconds by default.
- When the decision is `confirm`, a `confirm_request` is sent and the runner waits for `confirm_response`, **counted separately** with a default of 10 minutes (600 seconds, waiting for a human reply; consistent with the default upper bound of the Claude PreToolUse hook; author decision 2026-11-23).
- Both timeouts are configurable in the runner. Errors or timeouts are always treated as `block`.
- `Confirmation.by` is a test identity reported by the caller and **does not mean T4/T8 authentication has been completed**.
- Late, duplicate, or decisions/confirmations that do not match a waiting item return `stale_response` and do not change decisions already made.
- Requests that cannot be parsed get an `error` reply, possibly without `requestId`; the normal task continues.

### 2.3 Cancellation and termination

- `cancel` is idempotent; it is a no-op when `idle`. A valid cancel before termination moves the task to `stopping`; once the termination result is chosen it is not overwritten. The only exception: for a cancel received before session creation completes, if the loader or session creation subsequently fails, the result becomes a `run.failed` with a reason (first-event rule, see 2.1; author decision 2026-11-23). A cancel received while waiting for the diagnostic file to open is not part of this exception: the wait ends immediately, no session is created, and it wraps up as `run.cancelled` (see 2.1).
- During cleanup no more progress events are published, with two exceptions, both always sent before the terminal event: `model.request.finished` (an aborted request only ends during cleanup); `steer.undelivered` (the steer delivery report, also sent on cancellation, see 2.5; author 2026-11-29: "for question 2, send it (as the second exception in contract 2.3, sent before the terminal event)"). When the runner is force-killed, a request in progress will not have this event. Finally only one kind of terminal event is published (`run.settled` / `run.failed` / `run.cancelled`, see `agent-events.md`).
- When an error completion races with cancellation, the first termination cause observed serially by the engine is taken. An internal cleanup failure becomes `run.failed`.
- After receiving termination, the runner closes the connection and listener and exits.
- With no client connection, or no start after connecting, the runner exits after a default idle timeout of 30 seconds. A client disconnect triggers cancellation and exit, without waiting for reconnection.

### 2.4 Error layering

Protocol validation errors use `error` messages; run exceptions of an accepted task use `run.failed` events. The raw engine event recording (pi-agent-core events and `model_request_retry` from this project's retry layer, see `agent-events.md` 2.1) is written only to the runner's local diagnostic file and does not enter the protocol.

### 2.5 Steer (`steer`, T24-3)

- **When accepted**: from the moment `run.started` is published until, during the end-of-run cleanup, core has stopped (`prompt()` has returned and the `agent_end` listeners have finished) and the runner starts giving the delivery report. Steer messages arriving after natural completion, during cleanup, are also accepted, and are reported as `queued`. On acceptance the runner calls pi-agent-core's `agent.steer({role:"user", content:text, timestamp})` and sends back no acknowledgement message.
- **Rejection** (all carrying the `requestId` of that `steer`; the task is unaffected): runner `idle` (no `start_task` accepted yet), or the task accepted but `run.started` not yet published -> `error{code:"not_running"}` (decision #7: when idle it is not treated as a new task); delivery report already given (late cleanup) or runner already `finished` -> `error{code:"run_finished"}`. Rejecting a `steer` does not close the connection (unlike `run_finished` for `start_task`; the runner closes the connection after the task ends anyway). How the web page presents these two error codes is implemented by T26.
- **Entering the context**: each steer message is a separate `role:"user"` message, entering the context in the order the runner received them, without concatenation. `steeringMode` is `"all"` (decision #8): steer messages that arrive before the same dequeue point are sent together in the same request. Which request they appear in is decided by core (`docs/plans/2026-11-29-T24-analysis/steer-state-machine.md` Section 2): those arriving during tool execution or a model reply go into the next request after this turn ends; those arriving during a final plain-text reply cause core to run one more turn to send them.
- **Three delivery categories** (author 2026-11-29: "the delivery definition is unified into three categories, and each steer message belongs to exactly one"): here a "request" means one model request the runner hands to the model layer (retries by this project's retry layer count as the same request; aborted requests also count), and "gets a response" means the final assistant reply of that request (after retries) has a `stopReason` that is not `error`/`aborted`. Each accepted steer message belongs to exactly one of the following categories:
  - **Delivered**: appeared in some request, and that request got a response;
  - **Undelivered-`queued`**: never entered any request (for example it arrived after core last took from the queue, or was still in the queue when the model reply errored or was aborted);
  - **Undelivered-`no_response`**: entered a request, but none of the requests carrying it got a response (for example the request it was in was cancelled or errored).
- **Delivery report**: once core stops during cleanup (the same for natural completion, model failure and cancellation), the runner stops accepting steer messages, clears core's steering queue (so they will not be merged into another task), and before the terminal event sends one progress event `steer.undelivered{texts, reason}` (`agent-events.md`) for each non-empty category: `queued` first, then `no_response`; the `texts` of the two are disjoint, and their union equals all undelivered steer messages; delivered ones are not reported. The runner does not automatically continue running for undelivered steer messages (decision #6, does not call `continue()`). When cleanup fails or times out (`run.failed` with the cleanup reason), this report may be absent.

## 3. Error and state semantics

| Situation | Returns | How the caller should handle it |
|---|---|---|
| Message is invalid JSON, missing fields, or has an invalid type/path/decision | `error{code:"invalid_message"}`, `requestId` may be absent | Correct and resend; still `idle` if not started |
| `start_task` again while running | `error{requestId: the second one's, code:"already_running"}` | Use `requestId` to distinguish from the first start; the original task is unaffected |
| Start after the task has ended | `error{code:"run_finished"}` and close | Start a new runner |
| `steer` received before the run (`idle` or before `run.started`) | `error{code:"not_running"}`, not closed | The steer message was not accepted; send it as a new task or wait for the run to start (T26) |
| `steer` received after the delivery report is given (late cleanup) or after `finished` | `error{code:"run_finished"}`, not closed | The steer message was not accepted; send it as a new task (T26) |
| `policy`, `resume` or `sessionDir` | `error{code:"not_implemented"}` | Not yet supported; use `callback` without `resume` or `sessionDir` |
| Late/duplicate/mismatched decision or confirmation | `error{code:"stale_response"}` | Ignore; decisions already made are unchanged |
| Runner internal error (not a task failure) | `error{code:"internal"}` (reserved: the T1 runner has no path that emits it yet, see implementation notes "T1 wrap-up" overall review M6) | Treat as unrecoverable, restart the runner |
| Run exception of an accepted task | `run.failed{reason}` event | Handle as a terminal event |

### Timeouts and defaults

| Item | Default | Configurable |
|---|---|---|
| Interception wait | 30 seconds, treated as block on timeout | Yes (runner configuration) |
| Confirmation wait | 10 minutes (600 seconds), counted separately, treated as block on timeout | Yes |
| Idle / unstarted connection | Exit after 30 seconds | Yes |
| Cleanup (after cancel or end) | 5 seconds; on timeout or failure a `run.failed` with a reason is sent and the runner exits non-zero | No |
| Diagnostic file open (`--record-pi-events`, before session creation) | 5 seconds; on failure or timeout only a `run.failed` with a reason is sent and no tool is executed; a cancel received during the wait wraps up immediately as `run.cancelled` | No |
| Model request retry | This project's retry layer outside the streaming function (core has no automatic retry, decision #14): only errors that pi-ai `isRetryableAssistantError` judges transient (429, 5xx, connection errors, etc.) are retried, context overflow is not retried; at most 3 retries, backoff 2/4/8 seconds, `run.failed` after about 14 seconds once exhausted; a cancel received during backoff stops immediately | No |

**Connection origin**: the runner listens only on 127.0.0.1 and rejects connections carrying an `Origin` header during the handshake (browser pages always carry one, while the launcher's process client does not); a rejected connection does not occupy the sole client slot. This blocks only same-machine browser pages; caller identity authentication is implemented by T4/T8 (author decision 2026-11-23).

**Process exit**: the runner exits after the terminal event has been sent and cleanup is complete, on idle timeout, on client disconnect, or on receiving SIGTERM. The exit code reflects only the cleanup result: 0 if cleanup succeeds, non-zero if cleanup fails or exceeds the cleanup deadline; a task's own failure (a `run.failed` coming from the model or a tool) does not affect the exit code (author decision 2026-11-23).

When cleanup is stuck in a system call (for example a blocked diagnostic file write), the runner first sends a `run.failed` with a reason, but the process may be unable to exit on its own (Node must reclaim the stuck thread-pool thread on exit). Therefore the launcher must set a stop deadline (default 10 seconds, no less than the 5-second cleanup + 1 second for closing the connection), and on expiry force-kill the runner's entire process group and treat it as a non-zero exit (author decision 2026-11-23). The stop deadline starts counting from the earliest moment the launcher has reason to believe the runner should exit: issuing a cancel or SIGTERM, receiving a terminal event (`run.settled`/`run.failed`/`run.cancelled`), or the client connection closing/disconnecting, whichever is earliest; the runner's own idle timeout may not be perceptible to the launcher and need not be covered. Timing uses a monotonic clock (such as `performance.now()`), not system time. The stop deadline must be clearly longer than the runner's internal wrap-up bound: engine cleanup 5 seconds + fallback 1 second + waiting for the client to close 1 second = 7 seconds < 10 seconds, otherwise a runner in normal wrap-up would be force-killed (author decision 2026-11-24). The diagnostic file open wait (at most 5 seconds) happens before the terminal event and races with cancellation: when a cancel is issued the wait ends immediately, and the terminal event is sent only when the wait times out; both are earlier than the start of cleanup and do not stack onto the cleanup deadline, so the stop deadline still counts from the earliest exit signal and the arithmetic 7 seconds < 10 seconds above is unchanged; when a stuck thread-pool thread from a hung open prevents the runner from exiting on its own, the launcher likewise force-kills it on expiry (author decision 2026-11-25).

**Tool processes**: the bash tool's child process forms its own process group and is not in the runner's process group. On timeout or cancellation, `SIGKILL` is sent to its entire process group; during the end-of-run cleanup (natural completion, failure and cancellation all go through this step, after aborting the agent and before waiting for it to stop, hence before the terminal event, and already executed even when the wait exceeds the 5-second cleanup deadline), `SIGKILL` is sent to every process group that bash started during this run; if ending one group fails, the remaining groups are still attempted, and after all attempts the first error is reported as a cleanup failure (ESRCH and EPERM are treated as that group having ended, see `tools.md` 1.2), including groups whose command has exited normally and left only background child processes (`tools.md` 1.2; author 2026-11-29: "when the run ends, kill bash's entire process group"); when the runner is force-killed, a running tool may be left behind. This is a known limitation, to be handled by the sandbox task reclaiming everything with containers or cgroups (author decision 2026-11-23).

**Activated tools**: the runner startup parameter `--tools <name,name>` specifies which tools in the tool list of `tools.md` (`TOOL_NAMES`, from T24-5 on `read, edit, write, bash, search`) are activated, and only those are declared to the model; when not given, all tools in the list are activated; if a name is empty or not in the list, the runner does not listen and exits non-zero. The system prompt is a fixed short text (decision #16) and does not change with the tool list. The declared list is only the first line of defense: caller interception must still reject tools outside the list (author decision 2026-11-24; changed to this project's tool list in T24-2).

**Thinking level**: the runner startup parameter `--thinking <level>` sets the thinking level of pi-agent-core, with values being level names supported by core (off/minimal/low/medium/high/xhigh/max); when the model entry does not support thinking, it is downgraded via pi-ai `clampThinkingLevel`; when not given it is `off` (consistent with previous behavior); for an unrecognized value the runner does not listen and exits non-zero. Thinking content exists only in raw events and does not enter the final answer text handed to the caller, such as `message.completed` (author decision 2026-11-24).

**External programs and offline**: ~~pi's grep depends on ripgrep, so the runner requires `rg` to be on PATH, installed by the deploying party. The runner process sets `PI_OFFLINE=1`, and pi must not go online at runtime to download tools or packages; when `rg` is missing a grep call returns an error result and does not silently download (author decision 2026-11-24).~~ From T24-2 on the runner no longer contains pi-coding-agent (and so has no pi built-in tools that would go online to download), only bash, does not depend on `rg`, and no longer sets `PI_OFFLINE`; the search tool's requirements on external programs are re-specified in T24-5. From T24-5 on: search requires BSD grep or GNU grep ≥ 2.12 on PATH (`retrieval.md` 2.1), does not need `rg`, and does not go online.

**Session root directory**: the runner must be configured with `sessionsRoot` at startup (CLI `--sessions-root`), with no default. ~~`start_task.sessionDir` can only be a relative path under it; if it is an absolute path, escapes via `..`, or leaves the root through a symlink, the task ends with a `run.failed` with a reason and no session is created (author decision 2026-11-23).~~ From T24-2 on `sessionDir` returns `not_implemented` (see 2.1); session storage is implemented in T25, at which point the validation of `sessionDir` will be re-specified.

**Transport: stdio bridge**: the evaluation framework runs the runner in a container and communicates through `docker exec -i`, where only stdin/stdout are available, so a bridge is provided: `node stdio-bridge.js --runner <runner main.js> -- <runner arguments...>` (`packages/engine-client/src/stdio-bridge.ts`). The bridge starts the runner with the launcher (`spawnRunner`), reads the `RUNNER_LISTENING` port and connects to `ws://127.0.0.1:<port>` (without `Origin`). Each line from stdin is sent as-is as one WebSocket text frame; each received frame is written as-is as one line on stdout, and stdout carries protocol lines only. The bridge neither validates nor rewrites messages; validation stays at the two ends (an invalid JSON line is forwarded as usual and the runner replies `invalid_message`). When a frame contains a newline, the bridge writes an explanation to stderr, terminates the runner and exits with 2. On stdin EOF the bridge closes the WebSocket, and the runner cancels and exits as on disconnect (see "Process exit" in Section 3); after the WebSocket closes, the bridge waits for the runner to exit according to the launcher's stop deadline, and the bridge's exit code equals the runner's exit code, or 137 if the runner is force-killed (terminated by signal or at the stop deadline). The runner's stderr is written as-is to the bridge's stderr after the runner exits (not a live stream). When the runner exits before listening, the bridge writes out its stderr and exits with its exit code (1 if there is none) (author decision 2026-11-25, T2-4).

## 4. Examples

Normal:
```json
{"type":"start_task","requestId":"A","sessionId":"s1","prompt":"fix","model":{"provider":"fake","id":"m"},"contextFiles":[{"repo":"r1","path":"AGENTS.md","content":"...","sourceCommit":"abc"},{"repo":"r2","path":"AGENTS.md","content":"...","sourceCommit":"def"}],"interceptMode":"callback"}
{"type":"accepted","requestId":"A","sessionId":"s1"}
{"type":"intercept_request","callId":"c1","toolName":"bash","input":{"command":"ls"}}
{"type":"intercept_decision","requestId":"D1","callId":"c1","decision":"allow"}
{"type":"cancel","requestId":"C1"}
```

Error: second start while running (requestId B)
```json
// the earlier start_task A is still running; the caller sent another start_task with requestId B
{"type":"error","requestId":"B","code":"already_running","message":"a task is already running"}
```

## 5. 0B capability comparison (pi and Claude Agent SDK)

Source: `#### 0B.1 Capability x pi x Claude Agent SDK` in `docs/reviews/step01-pi-integration.md` (with citations and probe numbers; this is a condensed version). The pi column has been probed on 1.5.1; **the Claude column was compared only against `sdk.d.ts` (0.3.322) and the official documentation, not tested in practice, and T1 does not connect Claude.**

| Capability | pi 1.5.1 | Claude Agent SDK 0.3.322 | Boundary of the unified interface |
|---|---|---|---|
| Allow before tool execution | Extension `tool_call` handler returns undefined | PreToolUse hook returns `{}` / allow; `canUseTool` returns allow | Both sides can express `allow`. The Claude adapter should choose PreToolUse (canUseTool can be bypassed by allow rules). pi calls where the tool does not exist or argument validation fails do not go through `tool_call` and send no intercept request |
| Block and let the model see the reason | Returns `{block:true, reason}`; a handler that throws also blocks (fail closed) | PreToolUse `deny` + reason; a callback that throws allows by default (fail open), so `onFailure:"block"` must be set | Both sides can express `block`+reason. The default behavior on error is opposite, so a future Claude adapter must set `onFailure:"block"` |
| Rewrite input | Modify `event.input` in place in the handler, with no re-validation after modification | `updatedInput` | `Decision` has no rewrite field, not required in T1 |
| Async wait for a decision | The handler can be async, has no timeout, and does not give up waiting on abort | The callback has `signal` and timeout (PreToolUse default 600 seconds) | The timeouts of 30 seconds for interception and 600 seconds for confirmation, treating timeout as block, and releasing the wait on cancel are all the runner's responsibility |
| Confirmation | No built-in "ask the user" decision value; `ctx.ui.confirm` returns false when there is no UI | PreToolUse `ask` goes to canUseTool | Confirmation is done by the runner inside the interception wait (`confirm_request`/`confirm_response`), without using the engine's native UI |
| Cancellation | When `session.abort()` returns, `agent_settled{aborted:true}` has been sent; `dispose()` does not wait | `abortController`; `Query.interrupt()`/`close()` | Both sides can express `cancel`; `run.cancelled` is determined by the runner after cleanup completes. The result shape of Claude after cancellation is unverified |
| Streaming events | `session.subscribe`: `text_delta`, `message_end`, `tool_execution_start/end`, `agent_settled` | `stream_event`, `SDKAssistantMessage`, `tool_use`/tool_result, `SDKResultMessage` | The unified interface requires only text.delta, message.completed, tool.started/finished and a single terminal event, with the terminal event produced by the runner. Claude's `message.completed` must be aggregated by message id |
| Session files and resume | `SessionManager.create/open/inMemory`, located by file path | `resume: session-id`, directory decided by the CLI | `resume.sessionFileRef` is an engine-opaque reference (pi path / Claude session ID); `sessionDir` has a counterpart only in pi. In T1 resume returns `not_implemented`, and the runner uses an inMemory session |

## 6. Change log

| Date | Change | Related decision | Affected callers |
|---|---|---|---|
| 2026-11-09 | Initial version: all messages, lifecycle, error codes | T1-4 | T1-9A, T1-9B, T2, T3, T5 |
| 2026-11-24 | Added runner startup parameter `--tools` (activated tool list) | Author 2026-11-24 (fixing a process defect after 10B 0/5: the system prompt pushes bash while interception rejects bash) | T1-10A4, T1-10B/10C, T3 |
| 2026-11-24 | The runner depends on `rg` on PATH, and the process sets `PI_OFFLINE=1` to forbid runtime downloads | Author 2026-11-24 (10A4 found that when rg is missing, pi grep downloads from GitHub into a location outside the workspace) | T1-10A4, deployment (including the final-review Linux image) |
| 2026-11-24 | Added runner startup parameter `--thinking` (default off); thinking content does not enter the final answer text | Author 2026-11-24 (10B second run: the process defect was fixed, and format failures showed up as reasoning written into the final answer) | T1-10A6, T1-10B/10C, T2 |
| 2026-11-25 | Failure to open the diagnostic file (`--record-pi-events`) is a startup failure: wait for the open result before creating the session, at most 5 seconds; on failure or timeout only `run.failed` is sent and no tool is executed; a cancel received during the wait wraps up immediately as `run.cancelled`; "diagnostic file open" added to the timeout table | Author 2026-11-25 (T1 overall review M3, plan A2+3) | T2-1, T2 evaluation framework (callers that use `--record-pi-events`) |
| 2026-11-25 | Wording correction: in the sentence in the first-event rule about cancellation during the wait, "at this point no file has been opened" changed to "at this point the open has not completed" (after cancellation the underlying open may still complete later) | Author 2026-11-25 (T2-1 rework) | None (behavior unchanged) |
| 2026-11-25 | 2.3: `model.request.finished` is allowed through during cleanup (before the terminal event); a request in progress at force-kill has no such event | Evaluation framework requirement (T2-3) | T2 evaluation framework |
| 2026-11-25 | Added transport "stdio bridge": stdin/stdout lines correspond one-to-one with WebSocket frames, with exit code conventions (the runner's exit code, 137 on force-kill, 2 when a frame contains a newline) | Evaluation framework requirement (T2-4) | T2 evaluation framework |
| 2026-11-29 | Engine changed to pi-agent-core (`RunSnapshot.engine.name` is `pi-agent-core`): `sessionDir` returns `not_implemented`; `--tools` changed to this project's tool list (T24-2 has only bash; all activated when not given); model request retry is now implemented by this project's retry layer (rules unchanged: at most 3 times, 2/4/8 seconds); tool processes are ended by process group; no longer depends on `rg`, does not set `PI_OFFLINE`; diagnostic recording changed to core events | 018 (switch to pi-agent-core); T24 plan #14, #16; T24-2 | T24-S evaluation, engine-client, T2 evaluation framework |
| 2026-11-29 | Added client message `steer`, error code `not_running`, 2.5 Steer (three delivery categories and the `steer.undelivered` report); 2.3 allows `steer.undelivered` through during cleanup as the second exception; `run_finished` for `steer` does not close the connection | Decisions #6/#7/#8 (author 2026-11-29); T24-3 | engine-client (`steer(text)`), T26 web page; the Python client is unaffected (does not send `steer`) |
| 2026-11-30 | Activated tools: the tool list changed to `read, edit, write, bash` (`tools.md` 1.3–1.6) | T24-4; #18 (author 2026-11-30: "go with all the suggestions") | runner `--tools`, caller interception |
| 2026-11-30 | Activated tools: `search` added to the tool list (`tools.md` 1.7, `retrieval.md`); search requires BSD grep or GNU grep ≥ 2.12 on PATH | T24-5; #18; 018 decision 9 | runner `--tools`, caller interception, deployment image (needs grep) |
