# Raw core event samples

All `.jsonl` files here are **real CoreEngine output** (since T24-2); there are no hand-written events. They are recorded by `scripts/record-pi-fixtures.ts`; verification: `tests/integration/core-recording.test.ts` runs the same set of assertions against a live recording and against the files in this directory. The samples from the pi-coding-agent period and the 10B/10C real API samples are still in `../pi-events/` (event names and shapes are the same as core's; the converter tests keep using the real API samples).

- Engine: `CoreEngine` (`@earendil-works/pi-agent-core` **1.5.1**, unmodified) + this project's retry layer and bash tool; the recording is the runner's `--record-pi-events` file: core `Agent.subscribe` events plus the retry layer's `model_request_retry`, `JSON.stringify`'d on receipt
- Model: the fake OpenAI-compatible service from Task 2A, provider `fake`, model `fake-model`
- Retry: `maxRetries: 2, baseDelayMs: 20` (the same count as the fast configuration from 0B.2); every interception is allowed; `contextFiles` is empty
- The working directory is a temporary directory created fresh each time, containing only `hello.txt` (content `hello from fixture\n`), deleted after recording
- The recording function throws, and writes no file, if the fake service's `errors` is non-empty, the request count differs from the number of scripted turns, or the terminal event is not `run.settled`

| File | Scenario (`--scenario`) | Fake service script |
|---|---|---|
| `text-only.jsonl` | `text` | 1 turn of text `Hello` `, ` `world` |
| `tool-call-then-text.jsonl` | `tool` | `bash({command:"cat hello.txt"})` (id `call_fixture_1`), then text `The file ` `says hello.` |
| `retry.jsonl` | `retry` | HTTP 500, then text `recov` `ered` |
| `retry-drop.jsonl` | `retry-drop` | disconnects after sending `par` `tial-`, then text `recov` `ered` |

Generate: `pnpm tsx scripts/record-pi-fixtures.ts --scenario <scenario> --output tests/fixtures/core-events/<file>`.

Key sequences: a failed attempt that is retried has no `message_end`, only one `model_request_retry{attempt, message}`; the whole run has only one `agent_end` (core has no `agent_settled` or `auto_retry_*`). In `retry-drop`, deltas already sent by the failed attempt are not retracted.

Redaction: the numbers in `timestamp` and `durationMs` become `0`; the temporary root directory (including its realpath) becomes `<tmp>`, the home directory becomes `<home>`; the recording function throws if the temporary or home directory still appears after replacement.
