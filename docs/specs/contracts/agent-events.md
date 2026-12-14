# Contract: Agent event protocol (agent-events)

> Responsibility: interfaces between modules, input/output structures, behavioral conventions, error and state semantics. No internal implementation.

- **Provider**: `packages/engine-protocol` (types and zod schemas), `packages/engine-runner` (`convertCoreEvent`, `createRunEvents`)
- **Callers**: engine adapter (Task 8B), runner (Task 9A), host/storage, clients
- **Related design**: design.md (sections on event streams and termination semantics); for pi event semantics see `docs/reviews/step01-pi-integration.md` 0B.1, 0B.2; from T24-2 on the engine is pi-agent-core (018)

## 1. Interface

### 1.1 Events

All events have a `type`. Fields are as follows; the schemas are in `agent-events.ts` (`AgentEventSchema`, etc.).

| type | Category | Fields |
|---|---|---|
| `run.started` | progress | `snapshot: RunSnapshot` |
| `text.delta` | progress | `text: string` |
| `message.completed` | progress | `role: "assistant"`, `text: string` |
| `model.request.finished` | progress | `stopReason: "stop"\|"toolUse"\|"length"\|"error"\|"aborted"`, `usage: {input, output, cacheRead, cacheWrite, reasoning} \| null`, `errorMessage?: string` |
| `tool.started` | progress | `callId: string`, `toolName: string`, `input: unknown` |
| `tool.finished` | progress | `callId: string`, `toolName: string`, `isError: boolean`, `output: unknown` |
| `steer.undelivered` | progress | `texts: string[]` (at least one), `reason: "queued" \| "no_response"` |
| `run.settled` | terminal | none |
| `run.failed` | terminal | `reason: string` |
| `run.cancelled` | terminal | none |

`model.request.finished`: emitted once when each model request ends, including failed retry attempts (`model_request_retry` from the retry layer, see 2.1) and aborted requests. `usage` being `null` means unknown (pi gave no usage, or input/output/cacheRead/cacheWrite are all 0); `reasoning` is a subset of `output` (already included in `output`, so billing must not add it again), and is 0 when pi gives none; `errorMessage` appears only when `stopReason` is `error`, truncated to 500 characters.

`steer.undelivered`: the steer delivery report, produced by the runner's bookkeeping, not from engine events; for the definition (the three categories, when it is sent, ordering, the two events being disjoint) see `engine.md` 2.5. `texts` are the original steer texts, in the order the runner received them.

`input` and `output` keep the original JSON-serializable structure (for example, the result of pi's `read` is `{content:[{type:"text",text}], ...}`), and are not assumed to be strings.

`RunSnapshot`:

```ts
{
  engine: { name: string; version: string };           // from T24-2 on name="pi-agent-core", version is the pi-agent-core package version resolved by the runner (before that, the pi-coding-agent adapter had name="pi")
  model: { provider: string; id: string };             // the model actually registered by 8A and handed to the session, not copied from StartTask
  contextFiles: { repo: string; path: string; sourceCommit: string; sha256: string }[];
}
```

`sha256` must match `^[0-9a-f]{64}$` (lowercase hexadecimal). It is computed by the runner from the content actually loaded, and values passed in by the caller are not trusted.

### 1.2 Sequenced events

`SequencedEvent = AgentEvent & { sessionId: string; seq: number; at: string }`, where `at` is a UTC ISO 8601 time ending in `Z` (consistent with `engine.md`; the schema is `z.string().datetime()`). The `tool.started.input` and `tool.finished.output` keys are always present, and `null` means pi gave no value.

### 1.3 Functions

- `convertCoreEvent(raw: unknown): ProgressEvent[]` (named `convertPiEvent` before T24-2): converts progress only and never produces terminal events; unknown or malformed input returns `[]` without throwing.
- `createRunEvents(sessionId, emit, now?)`: returns `{ publish(ProgressEvent), finish(TerminalEvent) }`. The optional third parameter `now: () => Date` is only for injecting a clock in tests, defaulting to `() => new Date()`.

## 2. Behavioral conventions

### 2.1 Mapping from engine events to this protocol

From T24-2 on, raw events come from pi-agent-core's `Agent.subscribe` (event names and shapes are the same as the same-named events of the earlier pi-coding-agent session), plus `model_request_retry` from this project's retry layer.

| Raw event | Event produced | Notes |
|---|---|---|
| `message_update` with `assistantMessageEvent.type === "text_delta"` | `text.delta{text: assistantMessageEvent.delta}` | Reads only `delta`, not `partial` (a shared mutable object that may be ahead of `delta`) |
| `message_end`, `message.role === "assistant"` and `stopReason` not `error`/`aborted` | `message.completed{role:"assistant", text}` | `text` is the concatenation of all `type:"text"` fragments in `message.content`; if empty after concatenation (e.g. a message containing only tool calls), nothing is produced |
| `message_end`, `message.role === "assistant"` (any `stopReason`) | `model.request.finished{stopReason, usage, errorMessage?}` | Produced for every assistant `message_end`, before the `message.completed` produced from the same event; `usage` is taken from `message.usage` |
| `message_end`, role is user/system/toolResult | none | |
| `message_end`, assistant message `stopReason` is `error`/`aborted` | only `model.request.finished` (see above) | The partial message of a failed attempt does not produce `message.completed` |
| `tool_execution_start{toolCallId, toolName, args}` | `tool.started{callId, toolName, input: args}` | |
| `tool_execution_end{toolCallId, toolName, result, isError}` | `tool.finished{callId, toolName, isError, output: result}` | `callId` corresponds to `tool.started` |
| `model_request_retry{attempt, message}` (this project's retry layer) | `model.request.finished{stopReason:"error", usage, errorMessage}` | A failed attempt that is retried: core sends no `message_end` for it, so the retry layer sends this event before starting the next attempt; same rules as the `message_end` rows above |
| `agent_start`, `agent_end`, `turn_start`, `turn_end`, `tool_execution_update` | none | |
| `message_start`, `text_start`, `text_end`, `toolcall_*`, `thinking_*` and other unknown events | none | Deliberately discarded |

Rows removed in T24-2: `auto_retry_start`/`auto_retry_end`, `agent_settled`, `entry_appended` (specific to the pi-coding-agent session; core does not have them).

`run.started` does not come from an engine event; the runner constructs and publishes it after the `Agent` is established, using the information actually loaded. `steer.undelivered` likewise does not come from an engine event (`engine.md` 2.5).

### 2.2 Retry residue rule (author decision 1, 2026-11-22)

`text_delta` already emitted by a failed attempt is converted into `text.delta` as usual, without retraction or marking. Therefore the concatenation of `text.delta` may contain text from a failed attempt (sample `retry-drop`: concatenates to `partial-recovered`); **the final text is that of `message.completed`** (this sample has only one `message.completed`, with the text `recovered`).

### 2.3 Sequence numbers

- `seq` is a **per-session** sequence number: allocated solely by `createRunEvents`, increasing consecutively from 1, with `run.started`, text, tool and terminal events sharing one sequence.
- The host/storage is responsible for cross-session global numbering (such as a storage cursor), which is outside this protocol; this protocol's `seq` is not used as global order.
- There is only one allocator of sequence numbers; other modules must not number or emit events themselves.

### 2.4 Termination

- A run has exactly one terminal event: the first call to `finish` publishes, and any later `finish` and `publish` are ignored (without throwing).
- The choice of terminal event is made by the engine based on the return of `agent.prompt()` (core has no `agent_settled`; when prompt returns, the agent is quiescent), the `stopReason` of the last assistant message, cancellation requests and cleanup results; the converter does not take part.
- `run.settled` and `run.cancelled` are published only after cleanup succeeds.
- `run.failed` is used for run failure; if the run cannot wrap up normally because cleanup failed, `reason` must state the cause, and process exit serves as the backstop.
- The service layer does not parse raw engine events and handles only this protocol's events.

## 3. Error and state semantics

| Situation | What is returned or thrown | How the caller should handle it |
|---|---|---|
| Input is not an object, fields are missing or have the wrong type | `convertPiEvent` returns `[]` | No handling needed |
| Unknown raw event type | `[]` | No handling needed |
| `publish` continues after termination / repeated `finish` | Silently ignored | No handling needed; no more events will be received |
| snapshot is missing fields or `sha256` has the wrong format | `AgentEventSchema.safeParse` fails | Reject the event at the boundary (the receiver) |

## 4. Examples

Normal (`text-only` sample):

```json
{"type":"run.started","snapshot":{"engine":{"name":"pi-agent-core","version":"1.5.1"},"model":{"provider":"fake","id":"fake-model"},"contextFiles":[]},"sessionId":"s1","seq":1,"at":"2026-01-01T00:00:00.000Z"}
{"type":"text.delta","text":"Hello","sessionId":"s1","seq":2,"at":"2026-01-01T00:00:00.001Z"}
{"type":"message.completed","role":"assistant","text":"Hello, world","sessionId":"s1","seq":5,"at":"2026-01-01T00:00:00.003Z"}
{"type":"run.settled","sessionId":"s1","seq":6,"at":"2026-01-01T00:00:00.004Z"}
```

Error: `{"type":"run.started","snapshot":{...,"contextFiles":[{"repo":"r","path":"p","sourceCommit":"c","sha256":"abc"}]}}` is rejected by the schema (sha256 is not 64 lowercase hexadecimal characters).

Model request finished (a failed attempt during retry, usage unknown):

```json
{"type":"model.request.finished","stopReason":"error","usage":null,"errorMessage":"500: {\"message\":\"scripted internal server error\"}","sessionId":"s1","seq":3,"at":"2026-01-01T00:00:00.002Z"}
{"type":"model.request.finished","stopReason":"stop","usage":{"input":1,"output":1,"cacheRead":0,"cacheWrite":0,"reasoning":0},"sessionId":"s1","seq":5,"at":"2026-01-01T00:00:00.003Z"}
```

## 5. Change log

| Date | Change | Related decision | Affected callers |
|---|---|---|---|
| 2026-11-22 | Initial version: event definitions, pi mapping, retry residue rule, sequence number and termination rules | Author decision 1 (retry residue text) | Tasks 4, 8B, 9A |
| 2026-11-25 | Added progress event `model.request.finished` (stop reason and usage at the end of each model request, including failed attempts and aborted requests) | Evaluation framework requirement (T1 deferred item, T2-3) | T2 evaluation framework, engine-client |
| 2026-11-25 | Corrected the mapping table: an assistant `message_end` with `error`/`aborted` still produces `model.request.finished`, but not `message.completed` (the original row said "none", contradicting the newly added row) | T2-3 spec review | None (behavior unchanged) |
| 2026-11-29 | Engine changed to pi-agent-core: the conversion function is renamed `convertCoreEvent`; the mapping table drops `agent_settled`, `auto_retry_*`, `entry_appended` and adds the retry layer's `model_request_retry` (each failed attempt that is retried still has its own `model.request.finished`); termination is now determined by the return of `prompt()`; `snapshot.engine.name` is `pi-agent-core` | 018; T24 plan #14; T24-2 | engine-runner, T2 evaluation framework (scripts that read `engine.name` and recording files) |
| 2026-11-29 | Added progress event `steer.undelivered{texts, reason}` (report of undelivered steer messages, `engine.md` 2.5) | Decision #6; author 2026-11-29 three delivery categories; T24-3 | engine-client, T26 web page, T2 evaluation framework (unrecognized event types must be ignored or passed through) |
