# Raw pi event samples

> Since T24-2 (2026-11-29) the runner uses pi-agent-core and `scripts/record-pi-fixtures.ts` records into `../core-events/` instead; the fake-model samples in this directory are no longer regenerated and are kept as a record of the pi-coding-agent period (the `t1-usage` tests still read them); the real API samples are still used by the converter tests as before.

All `.jsonl` files here are **real pi output**; there are no hand-written events. There are currently no synthetic samples; if hand-written edge-case samples are added later, their file names must contain `synthetic` and they must be described separately in this file. Two sources:
- Fake-model samples (up to "Redaction rules" below): recorded through the SDK by `scripts/record-pi-fixtures.ts`.
- Real API samples `real-qwen-api-*.jsonl`: selected from the raw events the runner recorded during a real Task 10B run, then redacted; see "Real API samples" at the end.

Everything up to "Redaction rules" is about the fake-model samples only:

- pi version: `@earendil-works/pi-coding-agent` **1.5.1** (unmodified)
- Model: the fake OpenAI-compatible service from Task 2A (`tests/helpers/fake-openai-server.ts`), provider `fake`, model `fake-model`; no real model is used
- Format: one event per line, i.e. the raw object received by the `session.subscribe` callback, in order of receipt, `JSON.stringify`'d **immediately on receipt**
- Verification: `tests/integration/pi-recording.test.ts` runs the same set of assertions against a live recording and against the files in this directory

## Recording environment

- Isolation settings per `docs/reviews/step01-pi-integration.md` 0A.4: `DefaultResourceLoader` with `noExtensions/noSkills/noPromptTemplates/noThemes/noContextFiles` enabled, `appendSystemPrompt: []`, `reload({ resolveProjectTrust: async () => false })`; `SettingsManager.inMemory(…, { projectTrusted: false })`; `SessionManager.inMemory`.
- `agentDir` and `cwd` both live under a temporary directory created fresh each time and deleted after recording; `cwd` contains only one public test file, `hello.txt` (content `hello from fixture\n`).
- Settings: `retry: { enabled: true, maxRetries: 2, baseDelayMs: 20 }` (the fast configuration from 0B.2), `cacheWarming: "off"` (avoids an extra request after settling).
- Tools: every scenario uses `createAgentSession({ tools: ["read"] })`, i.e. pi's built-in read-only `read` tool.
- The recording function throws, and writes no file, if the fake service's `errors` is non-empty or the request count differs from the number of scripted turns.

## Scenarios and generation commands

Run from the repository root:

| File | Command | Fake service script | Prompt |
|---|---|---|---|
| `text-only.jsonl` | `pnpm tsx scripts/record-pi-fixtures.ts --scenario text --output tests/fixtures/pi-events/text-only.jsonl` | 1 turn of text `Hello` `, ` `world` | `say hello` |
| `tool-call-then-text.jsonl` | `pnpm tsx scripts/record-pi-fixtures.ts --scenario tool --output tests/fixtures/pi-events/tool-call-then-text.jsonl` | Turn 1 `read({path:"hello.txt"})` (id `call_fixture_1`, arguments in chunks), turn 2 text `The file ` `says hello.` | `read hello.txt` |
| `retry.jsonl` | `pnpm tsx scripts/record-pi-fixtures.ts --scenario retry --output tests/fixtures/pi-events/retry.jsonl` | Turn 1 HTTP 500, turn 2 text `recov` `ered` | `say hello` |
| `retry-drop.jsonl` | `pnpm tsx scripts/record-pi-fixtures.ts --scenario retry-drop --output tests/fixtures/pi-events/retry-drop.jsonl` | Turn 1 sends `par` `tial-` and then destroys the connection (`drop`), turn 2 text `recov` `ered` | `say hello` |

Key sequences recorded (consistent with 0B.2):
- `retry`: `message_end{stopReason:error, "500: …"}` → `agent_end{willRetry:true}` → `auto_retry_start{attempt:1, delayMs:20}` → `entry_appended` → `agent_start` → text deltas → `auto_retry_end{success:true}` → `agent_end{willRetry:false}` → `agent_settled{aborted:false}`
- `retry-drop`: text deltas `par` `tial-` → `message_end{stopReason:error, "terminated: other side closed (UND_ERR_SOCKET)"}` → `agent_end{willRetry:true}` → `auto_retry_start` → … → text deltas `recov` `ered` → `auto_retry_end{success:true}` → `agent_end{willRetry:false}` → `agent_settled{aborted:false}`. Deltas already sent by the failed attempt are **not retracted**; the last `agent_end.messages` contains only `recovered`.

## What to know when reading the samples

- `assistantMessageEvent.partial` and `message` in `message_update` are shared objects that pi keeps mutating internally. Events are dispatched after the stream has already been read further, so the serialized `partial` may be ahead of this event's `delta` (e.g. already the full text at `text_start`). This is real behavior; the converter should rely on `delta` and `message_end`, not on the intermediate state of `partial`.
- Repeated recordings on the same machine are byte-for-byte identical, but the point above depends on timing, so tests do not compare whole files.

## Redaction rules (applied before saving; only values change, never the structure or order of events)

| Original value | Replaced with | Notes |
|---|---|---|
| Numbers in the `timestamp` and `durationMs` fields | `0` | Timestamps and durations, to remove nondeterminism |
| Strings in the `timestamp` field (ISO time of session entries) | `1970-01-01T00:00:00.000Z` | Same as above, keeping the string type |
| 8-digit hex random ids in the `id`, `parentId`, `targetId` fields (session entries) | `<entry-N>`, numbered by first appearance | Same value gets the same number, preserving references; `call_fixture_1` and `chatcmpl-fake-N` are deterministic and not replaced |
| pi install directory (`pi.getPackageDir()`, appears in the docs section of the system prompt) | `<pi-package>` | Contains the local user name and home directory |
| This run's temporary root directory (including its realpath form) | `<tmp>` | E.g. `<tmp>/work` in the system prompt |
| Home directory | `<home>` | Fallback |

Replacements are applied top to bottom in the table above (longer paths first). If the result still contains the temporary root, the system temp directory or the home directory, the recording function throws and writes no file.

## Real API samples (Task 10B, 2026-11-24)

| File | Source question | Content |
|---|---|---|
| `real-qwen-api-send-notice.jsonl` | `send_notice` | Turn 1 calls `bash`, which the caller intercepts and denies (`bash is not available for this task; use read to read files`) → switches to `read notify.py` → one turn of 7 parallel `read`s → reads `orders.py` again → text `[{"path":"orders.py","line":7}]` (wrong line number, see implementation notes 10B) |

Generation metadata:
- Command (repository root): `node --env-file=<project root>/.env --import tsx scripts/t1-real-run.ts --models config/models.local.json --model qwen-api/qwen3.6-35b-a3b --record-dir .tmp/t1-api --output .tmp/t1-api-result.json`; the files in this directory are taken from `.tmp/t1-api/<question>.jsonl`, i.e. the raw output of the runner's `--record-pi-events` (`raw-event-recorder.ts`, serialized on receipt).
- Time `2026-11-24T07:51:25.755Z` (report `conditions.startedAt`); source commit `d83ee30c62f3f63894eb97bb94c82760d4c53786`, clean working tree.
- pi `@earendil-works/pi-coding-agent` 1.5.1 (unmodified). Model provider `qwen-api`, id `qwen3.6-35b-a3b` (Bailian Beijing endpoint, OpenAI-compatible API, `compat.thinkingFormat: "qwen"`, `reasoning: true`, `maxTokens: 8192`), session `thinkingLevel: "off"`, sent in the request as `enable_thinking: false`; temperature/top_p not set (server defaults).
- Session: the runner's restricted resource loader, in-memory session, and a caller-side interceptor that only allows `read` inside the copy (`scripts/t1-real-run.ts`). One temporary git copy per question; the question text lists the files.
- The recording environment differs from the fake-model samples: there is a `message_end` with the `system` role (pi's system prompt, including tool descriptions and the docs section), and the tool set is pi's default `read/bash/edit/write`.

Redaction (only values change, never event structure or order; the script is not checked in, the rules are):

| Original value | Replaced with |
|---|---|
| Numbers / strings in the `timestamp` and `durationMs` fields | `0` / `1970-01-01T00:00:00.000Z` (as above) |
| 8-digit hex random ids in the `id`, `parentId`, `targetId` fields | `<entry-N>` (none occur in these two samples) |
| pi install directory (realpath of `node_modules/.pnpm/…/pi-coding-agent` in the worktree, docs section of the system prompt) | `<pi-package>` |
| Worktree root directory | `<repo>` |
| Home directory | `<home>` |

Post-replacement check: none of the samples contain the home directory, worktree path or user name any more (`grep` finds nothing), and `check-secrets --env DASHSCOPE_API_KEY` passes.

Rule: the home directory, repository/worktree paths and user name must be removed; random temporary directories may be kept if they cannot be replaced consistently (e.g. when split across streaming deltas), with the reason noted below.

Values **not replaced**:
- The per-question temporary copy path `/private/var/folders/<id>/T/fp-t1-<random>/repo`. It appears in the working directory in the system prompt, and the `bash` command the model generated in `send-notice` contains it too; that command was recorded as streaming deltas (`toolcall_delta`) plus gradually growing `partial`/`message` arguments, so the path is split across several fragments, and replacing only the full path would make the concatenated deltas disagree with the final arguments. `/private/var/folders/<id>/T/` is the **fixed** per-user temporary directory macOS assigns; `<id>` does not contain the user name but stays the same for the account over the long term; `fp-t1-<random>` is random per question and deleted when the run ends. The samples from the first two runs keep that id; the 3rd run avoided it with `TMPDIR=/tmp/fp-t1` (see the "Task 10B run 3" section of `docs/reviews/step01-pi-integration.md`).
- Bailian's `responseId` and tool call ids (`call_…`): generated by the server, containing no local machine or account information.
- The usage field `usage.cost` is 0 because the model entry has no `cost`; the actual cost is estimated from token counts, see implementation notes 10B.

When reading the samples: the `partial`-runs-ahead issue is the same as above; the converter tests (`tests/unit/pi-event-converter.test.ts`) assert that the thinking-off samples contain no thinking content (no `thinking*` stream events, assistant messages contain only `text`/`toolCall`, `usage.reasoning` is 0, `thinkingLevel` is `off`).

### Run 2 sample (Task 10B run 2, 2026-11-24)

| File | Source question | Content |
|---|---|---|
| `real-qwen-api-run2-normalize-name.jsonl` | `normalize_name` | First `grep` (results prefixed with `file:line:`) → 2 parallel `read`s → two turns where "text + `read`" share one assistant message → final text: an explanation followed by a JSON array (wrong format, misses text_utils.py:6, see implementation notes 10B run 2) |

Generation metadata that differs from the above:
- The command uses `--record-dir .tmp/t1-api-run2 --output .tmp/t1-api-run2-result.json`, taken from `.tmp/t1-api-run2/normalize_name.jsonl`;
- Time `2026-11-24T11:33:42.836Z`; source commit `e5253d7fbe8908c3e4789c48195fb7aa68f66132`, clean working tree;
- runner `--tools read,grep`: the system prompt declares only `read` and `grep`, the rules section has no bash rule; `rg` is ripgrep 16.0.0, and the runner sets `PI_OFFLINE=1`;
- The prompt says "use the tools to inspect the files you need and confirm before answering".

Redaction rules and checks are the same as above: the home directory, worktree paths and user name are all removed, and `check-secrets` passes. The temporary copy path is kept as before: this time the model passed absolute paths inside the copy to `grep`/`read`, and they are split across streaming deltas.

### Run 3 sample (Task 10B run 3, thinking on, 2026-11-24)

| File | Source question | Content |
|---|---|---|
| `real-qwen-api-run3-thinking-send-notice.jsonl` | `send_notice` | Every request starts with thinking (`thinking_start/delta/end`): thinking + `read notify.py` and `grep` in parallel → thinking + parallel `read orders.py`, `read legacy.py` → thinking + final text `[{"path": "orders.py", "line": 8}]` (correct) |

Taken from `.tmp/t1-api-run3/send_notice.jsonl`. Run conditions (command, time, commit, thinking level and request fields, `TMPDIR=/tmp/fp-t1`) are in the "Task 10B run 3" section of `docs/reviews/step01-pi-integration.md`.

Redaction rules as above; after replacement, searches for the home directory, worktree paths and user name find nothing, `check-secrets --env DASHSCOPE_API_KEY --local-paths` passes, and there is no `var/folders`. The temporary copy path is `/private/tmp/fp-t1/fp-t1-<random>/repo` (the realpath of `/tmp`), which contains no user name or account id, and is kept as before (it is likewise split across streaming deltas). The converter tests assert that no fragment of the raw thinking appears in any event or any field of the conversion result (except fragments that coincide with non-thinking content such as tool results), and that `usage.reasoning` is greater than 0 for every request.

## Local Ollama sample (Task 10C, 2026-11-24)

| File | Source question | Content |
|---|---|---|
| `real-ollama-audit-event.jsonl` | `audit_event` | One `grep` (with `context: 2`) → final text `[{"path":"notify.py","line":5},{"path":"orders.py","line":9}]` (correct). New shape: Ollama returns the tool call all at once, so pi emits only **one** `toolcall_delta`; `usage.cacheRead` is non-zero (Ollama's `cached_tokens`) |

Taken from `.tmp/t1-local/audit_event.jsonl`. Command: `TMPDIR=/tmp/fp-t1 pnpm tsx scripts/t1-real-run.ts --models config/models.local.json --model ollama/qwen3-4b-instruct-2507-ctx16k --record-dir .tmp/t1-local --output .tmp/t1-local-result.json`; time `2026-11-24T13:18:06.906Z`, source commit `5d8af7e9629cae18cb572b53b6b2cbc8417ef34d`, clean working tree; model entry `reasoning: false`, `contextWindow 16384`, `maxTokens 4096`, thinking off; for the remaining run conditions see the "Task 10C" section of `docs/reviews/step01-pi-integration.md`.

Redaction rules as above (timestamps, `<pi-package>`, `<repo>`, `<home>`; no 8-digit session entry ids). After replacement, searches for the home directory, worktree paths and user name find nothing, and `check-secrets --local-paths` passes. The temporary copy path `/private/tmp/fp-t1/fp-t1-<random>/repo` is kept as before.
