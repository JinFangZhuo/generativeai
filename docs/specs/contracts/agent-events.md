# Contract: Agent event protocol (agent-events)

> Responsibility: interfaces between modules, input/output structures, behavioral conventions, error and state semantics. No internal implementation.

- **Provider**: `packages/engine-protocol` (types and zod schemas), `packages/engine-runner` (`convertPiEvent`, `createRunEvents`)
- **Callers**: engine adapter (Task 8B), runner (Task 9A), host/storage, clients
- **Related design**: design.md (sections on event streams and termination semantics); for pi event semantics see `docs/reviews/step01-pi-integration.md` 0B.1, 0B.2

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
| `run.settled` | terminal | none |
| `run.failed` | terminal | `reason: string` |
| `run.cancelled` | terminal | none |

`model.request.finished`: emitted once when each model request ends, including failed retry attempts and aborted requests. `usage` being `null` means unknown (pi gave no usage, or input/output/cacheRead/cacheWrite are all 0); `reasoning` is a subset of `output` (already included in `output`, so billing must not add it again), and is 0 when pi gives none; `errorMessage` appears only when `stopReason` is `error`, truncated to 500 characters.

`input` and `output` keep the original JSON-serializable structure (for example, the result of pi's `read` is `{content:[{type:"text",text}], ...}`), and are not assumed to be strings.

`RunSnapshot`:

```ts
{
  engine: { name: string; version: string };           // pi adapter: name="pi", version is the pi package version resolved by the runner
  model: { provider: string; id: string };             // the model actually registered by 8A and handed to the session, not copied from StartTask
  contextFiles: { repo: string; path: string; sourceCommit: string; sha256: string }[];
}
```

`sha256` must match `^[0-9a-f]{64}$` (lowercase hexadecimal). It is computed by the runner from the content actually loaded, and values passed in by the caller are not trusted.

### 1.2 Sequenced events

`SequencedEvent = AgentEvent & { sessionId: string; seq: number; at: string }`, where `at` is a UTC ISO 8601 time ending in `Z` (consistent with `engine.md`; the schema is `z.string().datetime()`). The `tool.started.input` and `tool.finished.output` keys are always present, and `null` means pi gave no value.

### 1.3 Functions

- `convertPiEvent(raw: unknown): ProgressEvent[]`: converts progress only and never produces terminal events; unknown or malformed input returns `[]` without throwing.
- `createRunEvents(sessionId, emit, now?)`: returns `{ publish(ProgressEvent), finish(TerminalEvent) }`. The optional third parameter `now: () => Date` is only for injecting a clock in tests, defaulting to `() => new Date()`.

## 2. Behavioral conventions

### 2.1 Mapping from pi events to this protocol

| Raw pi event | Event produced | Notes |
|---|---|---|
| `message_update` with `assistantMessageEvent.type === "text_delta"` | `text.delta{text: assistantMessageEvent.delta}` | Reads only `delta`, not `partial` (a shared mutable object that may be ahead of `delta`) |
| `message_end`, `message.role === "assistant"` and `stopReason` not `error`/`aborted` | `message.completed{role:"assistant", text}` | `text` is the concatenation of all `type:"text"` fragments in `message.content`; if empty after concatenation (e.g. a message containing only tool calls), nothing is produced |
| `message_end`, `message.role === "assistant"` (any `stopReason`) | `model.request.finished{stopReason, usage, errorMessage?}` | Produced for every assistant `message_end`, before the `message.completed` produced from the same event; `usage` is taken from `message.usage` |
| `message_end`, role is user/system/toolResult | none | |
| `message_end`, assistant message `stopReason` is `error`/`aborted` | only `model.request.finished` (see above) | The partial message of a failed attempt does not produce `message.completed` |
| `tool_execution_start{toolCallId, toolName, args}` | `tool.started{callId, toolName, input: args}` | |
| `tool_execution_end{toolCallId, toolName, result, isError}` | `tool.finished{callId, toolName, isError, output: result}` | `callId` corresponds to `tool.started` |
| `agent_start`, `agent_end`, `turn_start`, `turn_end` | none | `agent_end` is not the final signal (on retry it carries `willRetry:true`) |
| `auto_retry_start`, `auto_retry_end` | none | Retry is an internal engine process |
| `agent_settled` | none | This is pi's final quiescence signal, but choosing the terminal event belongs to the engine (Task 8B); the converter does not produce one |
| `entry_appended`, `message_start`, `text_start`, `text_end`, `toolcall_*`, `thinking_*` and other unknown events | none | Deliberately discarded |

`run.started` does not come from a pi event; the runner constructs and publishes it after the session is established, using the information actually loaded.

### 2.2 Retry residue rule (author decision 1, 2026-11-22)

`text_delta` already emitted by a failed attempt is converted into `text.delta` as usual, without retraction or marking. Therefore the concatenation of `text.delta` may contain text from a failed attempt (sample `retry-drop`: concatenates to `partial-recovered`); **the final text is that of `message.completed`** (this sample has only one `message.completed`, with the text `recovered`).

### 2.3 Sequence numbers

- `seq` is a **per-session** sequence number: allocated solely by `createRunEvents`, increasing consecutively from 1, with `run.started`, text, tool and terminal events sharing one sequence.
- The host/storage is responsible for cross-session global numbering (such as a storage cursor), which is outside this protocol; this protocol's `seq` is not used as global order.
- There is only one allocator of sequence numbers; other modules must not number or emit events themselves.

### 2.4 Termination

- A run has exactly one terminal event: the first call to `finish` publishes, and any later `finish` and `publish` are ignored (without throwing).
- The choice of terminal event is made by the engine (Task 8B) based on pi's `agent_settled`, cancellation requests and cleanup results; the converter does not take part.
- `run.settled` and `run.cancelled` are published only after cleanup succeeds.
- `run.failed` is used for run failure; if the run cannot wrap up normally because cleanup failed, `reason` must state the cause, and process exit serves as the backstop.
- The service layer does not parse pi events and handles only this protocol's events.

## 3. Error and state semantics

| Situation | What is returned or thrown | How the caller should handle it |
|---|---|---|
| Input is not an object, fields are missing or have the wrong type | `convertPiEvent` returns `[]` | No handling needed |
| Unknown pi event type | `[]` | No handling needed |
| `publish` continues after termination / repeated `finish` | Silently ignored | No handling needed; no more events will be received |
| snapshot is missing fields or `sha256` has the wrong format | `AgentEventSchema.safeParse` fails | Reject the event at the boundary (the receiver) |

## 4. Examples

Normal (`text-only` sample):

```json
{"type":"run.started","snapshot":{"engine":{"name":"pi","version":"1.5.1"},"model":{"provider":"fake","id":"fake-model"},"contextFiles":[]},"sessionId":"s1","seq":1,"at":"2026-01-01T00:00:00.000Z"}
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
