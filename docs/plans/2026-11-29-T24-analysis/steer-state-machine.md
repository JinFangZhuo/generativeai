# pi-agent-core 1.5.1: `Agent.steer()` Semantics and the Loop State Machine (Based on Source Only)

- Source: `dist/agent.js`, `dist/agent-loop.js`, `dist/types.d.ts` (abbreviated below as `A:`, `L:`, `T:`), path
  `dist/` of the npm package `@earendil-works/pi-agent-core@1.5.1` (identical to the one installed in the repository's node_modules).
  Checked with `diff -r` to be **identical** to the installed version under the repository's `node_modules/.pnpm/@earendil-works+pi-agent-core@1.5.1_*/`.
- No paraphrase from decisions/018 or design.md is cited.
- Every conclusion was measured with a probe: `scripts/t24-analysis/steer-probe.mjs` (uses pi-ai's `createFauxCore` as the fake model, and records the user messages in each model request).
  "Probe X" after each conclusion refers to a case in this script; the output is pasted in section 6.

> **Erratum (2026-11-29, appended; body unchanged)**: in the 1.2 state diagram, the edge `Streaming --> Ending: stopReason=error|aborted` is drawn as going directly to Ending, which is inaccurate. The hard-exit path at `L:148-158` still `await config.finishTurn?.(...)` and emits `turn_end` and `agent_end` before returning; it just **does not dequeue** (dequeuing happens only at `L:90`, `L:116`, `L:191`). So on a hard exit, steer messages that land in the finishTurn hook or a turn_end listener also stay in the queue and belong to V2, and the accounting should report "undelivered". The conclusion "a hard exit does not pass through D1" is unchanged. Found after the T24-1 property test added "model error" turns (commit 0afed49; the counterexample has been fixed as a case).

> **Revision (2026-11-29, T24-3, appended; body unchanged)**: the INV of 3.1 and the accounting of 3.3 are redefined **per request** following the author's three delivery categories (author 2026-11-29: "Unify the delivery definition into three categories, each steer message belonging to exactly one: delivered (appeared in a request and got a response), undelivered-queued (never entered a request), undelivered-no_response (entered a request but got no response)."). The distinction between `undelivered` / `in-transcript-unanswered` in 3.3, based on the session record (`message_end`), is void; it is replaced by observing by reference at the streaming function boundary (implementation `packages/engine-runner/src/steer-ledger.ts`, spec `contracts/engine.md` 2.5). V5 is still `no_response`; a steer message that was only written into the record but carried by no request (the runner does not use prepareRequest/transformContext, so this does not actually occur) is now `queued`.

---

## 0. Mechanism overview (read this first)

1. `steer(m)` does only one thing: synchronously appends `m` to the tail of `steeringQueue` (`A:187-189` → `A:66-68`).
   It **does not check** whether a run is in progress, and emits no event; calling it at any time enqueues.
2. The queue is read only at **dequeue points** (`getSteeringMessages` → `steeringQueue.drain()`, `A:335-341`).
   The dequeue is `drain()`: in `"all"` mode it takes everything, in `"one-at-a-time"` mode only the head of the queue (`A:72-82`).
   The default is `"one-at-a-time"` (`A:141`); it can also be changed with a setter during a run, and the change takes effect from the next dequeue point (`A:173-175`).
3. Dequeued messages are first held in the local variable `pendingMessages`. Before the next model request, the loop emits
   `message_start`/`message_end` events for them one by one and pushes them into the loop context (`L:121-127`).
   When `Agent` receives `message_end` it appends the message to `state.messages`, i.e. writes it into the session record (`A:407-410`).
   Then `prepareRequest` → `transformContext` → `convertToLlm` → `streamFn` run in turn (`L:128-146`, `L:265-281`).
4. There are 4 dequeue points in total:
   - **D0**: at the start of a run (`L:90`). If entered from `continue()` and the last message is assistant, this one is skipped (`A:263-265`, `A:336-339`).
   - **D1**: after each normal turn ends, provided `finishTurn` did not return end (`L:191`).
   - **D2**: after `prepareNextTurn`, and executed **only when D1 got nothing** (`L:112-117`).
   - **D3**: when `continue()` is called while idle and the last message is assistant, the dequeued steer messages are used directly as the prompt (`A:262-266`).
5. In the following three cases the queue is **not** read again:
   - hard exit when the model reply is error/aborted (`L:148-158`);
   - `finishTurn` returns `{action:"end"}` (`L:186-189`);
   - between the last D1 and `finishRun`: during this time it waits for `getFollowUpMessages` and the `agent_end` listeners (`L:197`, `L:212`, `A:436-438`).

   Steer messages landing in these three cases **silently stay in the queue**, with no event or return value telling the caller.

---

## 1. State machine

### 1.1 State definitions

| State | Code location | Description |
|---|---|---|
| **Idle** | `activeRun === undefined` (`A:390`) | Not running; `isStreaming=false` (`A:386`) |
| **Start** | `A:345-357` → `L:48-61`/`L:64-75` | Sets `activeRun`, `isStreaming=true`; emits `agent_start`, `turn_start`, the prompt's message events; **D0** at `L:90` |
| **PrepareNextTurn** | `L:97-119` | Runs only from the second turn on: first calls the `prepareNextTurn` hook (`L:98`), then conditionally runs **D2** (`L:115-117`), then emits `turn_start` (`L:118`) |
| **Inject** (pending messages) | `L:121-127` | `pendingMessages` (steer/follow-up/prepared messages) get `message_end` events and are pushed into the context |
| **PrepareRequest** | `L:128-144` | The hook can replace the entire context, model and thinking level |
| **Streaming** | `L:146` → `L:265-340` | `transformContext`, `convertToLlm`, `getApiKey`, then calls `streamFn`; each delta emits `message_update` and awaits the listeners (`L:306-310`) |
| **ToolExec** | `L:161-177`, `L:372-470` | Parallel mode: prepare one by one, then execute together with `Promise.all` (`L:419-459`); sequential mode: execute one by one (`L:383-411`) |
| **FinishTurn** | `L:178-185` | Calls the `finishTurn` hook, then emits `turn_end` and awaits the listeners |
| **PollSteer** | `L:186-194` | If the decision is end, go straight to Ending; otherwise run **D1** (`L:191`) |
| **PollFollowUp** | `L:197-210` | After the inner loop exits, take the follow-up queue; explicitContinuation is also handled here |
| **Ending** | `L:157`/`L:187`/`L:212` emit `agent_end` | Awaits each listener in turn; at this point `isStreaming` is **still true** (comment at `T:359`: "remains true until awaited agent_end listeners settle") |
| **Failure** (abnormal wrap-up) | `A:361-363`, `A:368-384` | When the executor throws (e.g. a listener or hook throws), a synthetic set of message_end/turn_end/agent_end events is emitted |
| **Aborting** | `A:221-223` | **Not a separate code state**, just the flag `signal.aborted=true`. It changes the subsequent path within Streaming or ToolExec (see 1.3) |
| → `finishRun` → Idle | `A:385-391` | `isStreaming=false`, clears `activeRun`; the promises of `prompt()` and `waitForIdle()` resolve here |

### 1.2 mermaid

```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> Start: prompt() / continue()
    Start --> Inject: D0 takes steering (L:90)
    Inject --> PrepareRequest
    PrepareRequest --> Streaming
    Streaming --> Ending: stopReason=error|aborted<br/>hard exit, no dequeue (L:148-158)
    Streaming --> ToolExec: has toolCall
    Streaming --> FinishTurn: no toolCall
    ToolExec --> FinishTurn: all tools settle (L:459)
    FinishTurn --> Ending: finishTurn→end<br/>no dequeue (L:186-189)
    FinishTurn --> PollSteer
    PollSteer --> PrepareNextTurn: D1 (L:191)<br/>[hasMoreToolCalls || steering nonempty]
    PollSteer --> PollFollowUp: [no tool continuation && steering empty]
    PollFollowUp --> PrepareNextTurn: [followUp nonempty || explicitContinuation]
    PollFollowUp --> Ending: otherwise (L:210-212)
    PrepareNextTurn --> Inject: prepareNextTurn hook →<br/>D2 only when D1 empty (L:115-117)
    Ending --> Idle: agent_end listeners settle → finishRun (A:385-391)
    Start --> Failure: throws
    Inject --> Failure: throws
    Streaming --> Failure: throws
    ToolExec --> Failure: throws
    Failure --> Idle: synthetic agent_end → finishRun

    note right of Streaming
      abort(): provider returns aborted
      → hard exit, steering stays in the queue
    end note
    note right of ToolExec
      abort(): tools receive the signal, results produced as usual
      → FinishTurn → D1 **dequeues steering as usual**
      → Inject writes it into the session record → next request carries the aborted signal
      → hard exit (steer is in the record, but the model did not respond)
    end note
```

### 1.3 The path of abort

- `abort()` only calls `abortController.abort()` and **does not touch the queue** (`A:221-223`). Calling it while idle is a no-op (`activeRun` is undefined).
- **Abort during Streaming**: the streamFn convention is "failures are encoded in the stream as a message with stopReason aborted" (`T:11-16`),
  and faux checks the signal before each chunk (`faux.js:235-246`). So it takes the `L:148-158` hard exit, **without passing through D1**.
- **Abort during ToolExec**:
  - in parallel mode, tools not yet started get an "Operation aborted" result directly (`L:441-449`), and tools already started handle the signal themselves;
  - in sequential mode, `break` after the current tool ends (`L:408-410`).
  - In either mode it returns to `L:171-185`: FinishTurn → **D1 dequeues as usual** (`L:191`) → PrepareNextTurn → Inject (steer written into `state.messages`)
    → Streaming (`L:276` passes the aborted signal to streamFn) → provider returns aborted → hard exit.
  - Measured by probe E: the 2nd request contains `["P","S"]`, `aborted:true`; S is in the session record; the queue is empty.
- **Abort during FinishTurn or PrepareNextTurn**: same result as above. D1/D2 dequeue as usual, and the next request is aborted.

---

## 2. steer behavior in each state

"Enqueue" always happens synchronously (`A:187-189`). The table below is about: **which dequeue point takes it, and in which request it appears**.
Let Rk denote the k-th `streamFn` call.

| State when steer is called | When it is dequeued | Which request it appears in | Basis / measurement |
|---|---|---|---|
| **Idle (never run, or the last run has ended)** | Stays in the queue until D0 of the next `prompt()`; or D3 / D0 of `continue()` | The **first request** of the next run, placed **after** the new prompt (context order `[…, P, S]`) | `L:53` (prompt enters the context first) → `L:90` → `L:121-124`; probe A: `R1.users=["P","S"]` |
| Idle, then `reset()` is called | **Cleared, with no notification at all** | Never appears | `A:243-244`; probe H |
| Idle, then `continue()` is called (last message is assistant) | D3: dequeued and used as the prompt (`skipInitialSteeringPoll`) | R1 of this continue | `A:262-266`; probe I |
| **Start** (in the listeners of agent_start or the prompt's message events) | D0 | R1 of this run | `L:55-60` before `L:90` |
| **Streaming** (during transformContext, convertToLlm, streamFn, message_update listeners) | The current request is **already built**, so it waits for D1 after this turn ends | The next request R(k+1). Even if this turn is plain text with no tool call, D1 getting a message makes it **run one more turn** | `L:191-194`, `L:95`; probe B: `R2=["P","S"]` |
| **ToolExec** (including moments when some parallel tools have completed; including the before/afterToolCall hooks) | Must wait for D1 after **all tools** settle (`Promise.all`, `L:459`). Tool calls in the current assistant message are **not skipped** | R(k+1) | The comment at `T:241-243` matches the code: there is no queue-reading point between `L:146` and `L:177`; probe G |
| **FinishTurn** (during the finishTurn hook, turn_end listeners) | Returns decision≠end: D1 → R(k+1). Returns decision=end: **stays in the queue** | When it returns end, it does not appear within this run | `L:184-191`; probe F |
| **PrepareNextTurn** (while the hook runs, e.g. compacting the context) | If D1 got nothing, D2 takes it → enters **this** request. If D1 already got something (**in either mode**), it waits for the D1 after that | The former is R(k+1); the latter is R(k+2) | `L:115-117`; probe K (in `"all"` mode `DURING_PREP` enters R3, not R2) |
| **Inject / PrepareRequest** (during the steer message's own message_end listener, the prepareRequest hook) | This round's `pendingMessages` are already fixed, so it waits for D1 after this turn | R(k+2) relative to the one being injected | `L:121-127` |
| **PollFollowUp / Ending** (during agent_end listeners, `isStreaming` still true) | **Never dequeued again**, silently stays in the queue | Does not appear within this run; enters R1 as an "idle steer" at the next `prompt()` | `L:197-212`; probe C: after the run ends `hasQueuedMessages()=true`, `isStreaming=false` |
| Run **aborted during Streaming** (steer enqueued before or after abort both count) | Hard exit, **no dequeue**, stays in the queue | Does not appear within this run | `L:148-158`; probe D |
| Run **aborted during ToolExec/FinishTurn/PrepareNextTurn** | D1 dequeues as usual | Appears in **an aborted request** and is written into the session record, but the model **does not respond** | See 1.3; probe E |
| Failure (a listener or hook throws) | No dequeue, stays in the queue | Does not appear within this run | `A:361-363`, `A:368-384` |
| After `agent_end`, after `finishRun` | This is Idle | Same as the Idle row | `A:385-391` |

### 2.1 The difference between `"all"` and `"one-at-a-time"`

- The only difference is how many `drain()` takes at once (`A:72-82`). The positions of all dequeue points are the same.
- **one-at-a-time**: with n messages in the queue, it takes at least n dequeue points, i.e. at least n extra model requests, to deliver them all.
  Probe G: 3 steer messages inserted while 3 parallel tools execute actually produce R2=[S1], R3=[S1,S2], R4=[S1,S2,S3], 4 requests in total.
  If an abort, error or finishTurn end happens during this time, the remaining messages stay in the queue, so the risk of "staying in the queue" grows linearly with n.
- **all**: the 3 from the same moment are all delivered at once (probe G: R2=[S1,S2,S3], 2 requests in total).
  But it **does not guarantee** "messages enqueued before request R are all in R": D2 runs only when D1 is empty (probe K).
- The comment on D2 (`L:113-114`) states the author's intent: do not let one-at-a-time mode send two in the same turn.

### 2.2 Visibility of steering messages to `transformContext`, `convertToLlm`, `prepareRequest` and `prepareNextTurn`

- **transformContext, convertToLlm**: act on `context.messages` inside `streamAssistantResponse` (`L:267-272`);
  by then the steer has already been pushed in at `L:124`, so they **can see it, and can delete or modify it**.
  - The default `convertToLlm` keeps only the roles system/user/assistant/toolResult (`A:4-9`).
    So if a steer uses a custom role, it is **silently dropped from the request**, though it is still in the session record. Probe L: the roles in the request are `["system","user"]`, and the record has `custom-note`.
  - `normalizeContext` only prepends a system message and does not delete messages (`normalizeContext` in pi-ai `utils/transcript.ts`).
- **prepareRequest**: when it runs, pending messages are "already appended" (`T:152-153`), and the hook can replace the context wholesale (`L:133-134`), so it **can drop steer messages**.
- **prepareNextTurn**: it runs **before** Inject (`L:98` precedes `L:121`), so it can neither see nor drop the steer messages just dequeued in this round (they are still in the local variable `pendingMessages`).
  But it can replace the context, and so can drop earlier messages.
- Therefore the `message_end` event (i.e. "written into the session record") **does not prove** that a message entered a request.
  The two are equivalent only when the runner itself guarantees that "the hooks above do not delete messages newly appended after the previous request, and steer uses role:user".

---

## 3. Invariant and the runner's minimal addition

### 3.1 Precise statement

Let all requests in a session be ordered in time as R1, R2, …, and ctx(Rk) the message list passed to streamFn (compared by reference). For each steer message m:

> **INV**: m ends in exactly one of the two outcomes below.
> (a) **Delivered**: there is a smallest k such that m ∈ ctx(Rk) and the reply stopReason of Rk ∉ {aborted, error};
>     and for every j ≥ k, m appears **exactly once** in ctx(Rj) (from then on it is part of the history).
> (b) **Reported as undelivered**: the runner sends one "undelivered" report to the web page, and after the report m never enters any request again (it was not written into the session record, or the runner has explicitly told the user it is in the record).

What core itself guarantees:
- **No duplicates**: `drain` deletes on dequeue (`A:80`), and each message is pushed only once (`L:124`).
- **FIFO**: `A:67`, `A:75`.

### 3.2 Cases where core does not satisfy INV

| # | Case | Consequence | Basis |
|---|---|---|---|
| V1 | steer arrives after the last D1 (during agent_end listeners, getFollowUpMessages), and the run ends naturally | Silently stays in the queue; at the next `prompt()` it is **appended after the new task's prompt** and sent along | `L:197-212`, `L:90`; probes C, A |
| V2 | Hard exit (abort during Streaming, or a model error reply) | Silently stays in the queue, as V1 | `L:148-158`; probe D |
| V3 | `finishTurn` returns end | Silently stays in the queue | `L:186-189`; probe F |
| V4 | In one-at-a-time mode with several backlogged, the run ends midway due to V2 or V3 | The rest silently stay in the queue | `A:75-76` |
| V5 | Abort during ToolExec, FinishTurn or PrepareNextTurn | The message is dequeued and written into the session record, **entered an aborted request**, and the model did not respond; (a) is not satisfied, and core does not report (b) either; when the session continues the model will see it as history | 1.3; probe E |
| V6 | `reset()` called after a steer while idle | Cleared, with no notification at all | `A:243-244`; probe H |
| V7 | A throw leading to Failure | Silently stays in the queue | `A:361-363` |
| V8 | Custom role, or transformContext/prepareRequest deleted it | Written into the session record, but **did not enter the request**, with no notification at all | `A:4-9`, `L:133-134`, `L:267-272`; probe L |
| V9 | Wanting to "list undelivered messages" at the end of a run, with only the public API available | Not possible: `peekQueuedMessages()` in one-at-a-time mode **returns only the head of the queue**; `hasQueuedMessages()` returns only a boolean, and also counts the follow-up queue | `A:208-215`, `A:72-77`; probe J |
| V10 | Using `state.isStreaming` to judge "can steer" | isStreaming is still true in the Ending phase, but by then steer messages will no longer be dequeued | `A:355`, `A:386`, `T:359` |

### 3.3 The runner's minimal addition

About 15 lines in total, no new mechanism, only `subscribe` + a ledger.

```ts
let running = false;
const queued = new Set<AgentMessage>();   // steer() called but no message_end seen yet
const inCtx  = new Set<AgentMessage>();   // written into the session record, still waiting for a model response

agent.subscribe((e) => {
  if (e.type !== "message_end") return;
  if (queued.delete(e.message)) { inCtx.add(e.message); return; }         // same object reference: L:122-123 → A:409
  if (e.message.role === "assistant" && !["aborted","error"].includes(e.message.stopReason)) {
    for (const m of inCtx) report(m, "delivered");                        // the request carrying it returned normally
    inCtx.clear();
  }
});

function webSteer(m) {                       // m must be role:"user" (V8)
  if (!running) return report(m, "not-running");   // not handed to core when idle (entry point of V1, V6)
  queued.add(m); agent.steer(m);
}

async function runTask(p) {
  running = true;
  try { await agent.prompt(p); }             // on resolve, finishRun has already passed (A:365), so there are no more dequeue points
  finally {
    running = false;                         // set to false synchronously, closing the V10 window
    for (const m of queued) report(m, "undelivered");             // V1–V4, V7
    for (const m of inCtx)  report(m, "in-transcript-unanswered"); // V5 (it is already in the record; tell the user truthfully)
    queued.clear(); inCtx.clear();
    agent.clearSteeringQueue();              // keep core's queue consistent with the ledger, avoiding leakage into the next task (second half of V1)
  }
}
```

Two more constraints (no code needed, but they must be written into the spec):
- **C1**: steer messages use only `role:"user"`. The runner's own `transformContext` and `prepareRequest` must not delete "messages newly appended after the previous request" (V8).
  If ForgePilot's context compaction hangs on `prepareNextTurn`, it is naturally safe (`L:98` precedes `L:121`).
- **C2**: `reset()` may be called only after `runTask` ends. By then the ledger is empty, and V6 disappears naturally.

**Behavior choices requiring the author's decision** (they change the agent's behavior and cannot be decided unilaterally):
1. How to handle V1 (the message came too late, the run ended naturally):
   - Option 1: report undelivered (what the code above does);
   - Option 2: call `agent.continue()` once before `finally`, letting core's D3 send it (`A:262-266`, probe I measured it works).
     The cost is one more model request, and abort must be distinguished: after an abort the last message is also assistant, and `continue()` would **keep running against the user's intent to abort**.

   Recommendation: start with option 1; it is the simplest and its behavior is predictable.
2. Steer messages while idle: reject outright with "not-running", or treat as a new `prompt()`?
3. `steeringMode`:
   - `"all"`: fewer requests, smaller risk of staying in the queue (2.1);
   - default `"one-at-a-time"`: each steer message gets its own model response.

   Recommendation: use `"all"`.

---

## 4. fast-check property test design (design only; no dependencies installed, nothing written into the repository)

### 4.1 Subject under test

The subject under test is the runner shell of 3.3 plus the real `Agent` (unmodified).

The model is pi-ai's `createFauxCore({})` (`faux.d.ts:75-91`), with its `streamSimple` wrapped as the `streamFn`:
- on each call record `{ ctx: context.messages.slice(), aborted: signal.aborted }`;
- if `faux.getPendingResponseCount()===0`, automatically `appendResponses([fauxAssistantMessage("done")])`.
  Because steer brings extra turns, the script length cannot be computed exactly in advance (without topping up you get the error "No more faux responses queued", `faux.js:366`).

### 4.2 Generators

```ts
const turn = fc.oneof(
  fc.constant({ kind: "text" }),
  fc.record({ kind: fc.constant("tools"), n: fc.integer({ min: 1, max: 3 }),
              order: fc.array(fc.nat(), ...) /* completion order of parallel tools, converted to a permutation */ }));
const hookPoint = fc.constantFrom(
  "idleBefore", "start", "msgUpdate", "toolRunning", "betweenToolSettles",
  "beforeToolCall", "afterToolCall", "finishTurn", "turnEnd", "prepareNextTurn",
  "prepareRequest", "steerMessageEnd", "agentEnd", "idleAfter");
const action = fc.record({ turn: fc.nat(6), at: hookPoint, what: fc.constantFrom("steer", "steer2", "abort") });
const scenario = fc.record({
  script: fc.array(turn, { minLength: 1, maxLength: 6 }),
  actions: fc.array(action, { maxLength: 8 }),
  steeringMode: fc.constantFrom("all", "one-at-a-time"),
  toolExecution: fc.constantFrom("parallel", "sequential"),
  finishTurnEndAt: fc.option(fc.nat(6)),          // used to cover V3
});
fc.assert(fc.asyncProperty(scenario, run), { numRuns: 300, seed: <recorded>, endOnFailure: true });
```

### 4.3 Deterministic triggering: every moment is placed in a controlled callback, no real time

- Each hookPoint corresponds to an **await point** in core. Executing the action **synchronously** in the corresponding callback hits it exactly, with no race.
  `steer` itself is synchronous, so it lands in whatever state the callback it is called from is in. The correspondence:

  | hookPoint | Where it lands |
  |---|---|
  | `start` | agent_start listener |
  | `msgUpdate` | message_update listener (`L:306-310`), i.e. "during streaming" |
  | `beforeToolCall` / `afterToolCall` | the corresponding hook |
  | `toolRunning` | inside the tool's execute |
  | `finishTurn` / `prepareNextTurn` / `prepareRequest` | the corresponding hook |
  | `turnEnd` / `agentEnd` | the corresponding event listener |
  | `steerMessageEnd` | the steer message's own message_end listener |
  | `idleBefore` / `idleAfter` | before / after `runTask` |

- **Moments hard to trigger deterministically, and the corresponding solutions**:
  1. **Parallel tools "partly completed, partly still running"**:
     - Each tool's execute does `await gates[id].promise` (a controlled promise).
     - When the last tool starts executing (`tool_execution_start` count reaches n), start a driver coroutine:
       call `gates[id].resolve()` one by one in the generated permutation, before each resolve run the actions belonging to `betweenToolSettles`,
       and after the resolve `await new Promise(setImmediate)` to flush microtasks.
     - There are no other timers in the whole test, so the result is deterministic.
  2. **Between streaming chunks**:
     - faux's `tokensPerSecond` uses `setTimeout` (`faux.js:226-232`); it is not used here, keeping the default microtask scheduling.
     - Trigger in the `message_update` listener instead. core awaits each listener, so this is "between chunks".
     - For more chunks, pass `tokenSize:{min:1,max:1}` to faux.
  3. **The "after the last D1" window** (during `getFollowUpMessages` and agent_end):
     - `getFollowUpMessages` is an internal function of `Agent` and cannot be hooked.
     - Use the `agentEnd` listener instead: semantically both belong to V1.
  4. **abort landing in "streaming vs tools"**:
     - Landing in streaming: abort in `msgUpdate`; landing in tools: abort in `toolRunning`.
     - The tool implementation must respond to the signal: `await Promise.race([gate, abortedPromise(signal)])`, otherwise the driver coroutine gets stuck.
  5. **steer immediately after abort**: run the two actions in turn in the same callback; the order is determined by the array.

### 4.4 Assertions (for each scenario)

Let `R` denote the recorded request list, `S` all messages passed to `webSteer`, and `rep` the runner's reports (`Map<m, status>`).

```text
P1 unique and complete outcome: ∀m∈S: rep.get(m) is set exactly once, with value ∈ {delivered, undelivered, in-transcript-unanswered, not-running}
P2 no duplicates: ∀r∈R, ∀m∈S: count(r.ctx, m) ≤ 1
P3 meaning of delivered: rep=delivered ⇔ ∃k: m∈R[k].ctx and R[k]'s reply ended normally
   (map each R[k] to its assistant reply in message_end order)
P4 meaning of undelivered / not-running: m is in no R[k].ctx of this run, nor in agent.state.messages
P5 meaning of in-transcript-unanswered: m∈agent.state.messages, and every R[k] containing m is aborted/error
P6 monotonic: after m first appears in R[k], ∀j>k (within the same run, without transformContext) m∈R[j].ctx
P7 FIFO: in any R[k], the relative order of steer messages = the call order of webSteer
P8 one-at-a-time: between two adjacent requests, at most 1 new steer appears
P9 consistent wrap-up: after runTask ends agent.hasQueuedMessages()===false, and the ledger is empty
P10 (model property testing "our understanding of core"): if the scenario has no abort, no finishTurnEnd,
    and no steer at the agentEnd/idleAfter moments, then ∀m: rep=delivered
```

numRuns is set to 300 (≥200). On failure print the seed and the scenario shrunk by fast-check.
Each run creates a new `Agent` and a new faux, so cases do not affect one another.

---

## 5. Uncertain / not covered

- Whether a real provider actually sends an HTTP request when `streamFn` is called with a signal that is **already aborted**: only faux (checks at the start, `faux.js:235-240`) and the convention in `T:11-16` were checked; provider implementations were not read one by one.
  The V5 conclusion ("the model did not respond") does not depend on this, because the reply's stopReason is necessarily aborted.
- The ordering issue when `prepareNextTurn` returns `messages` (prepared messages injected mixed with steer messages, `L:121`) is not covered. It affects only order, not whether delivery happens.

---

## 6. Probe output (`node scripts/t24-analysis/steer-probe.mjs`, 2026-11-28)

```text
A idle-steer-then-prompt [{"users":["P","S"],"aborted":false}]
B steer-during-text-stream {"requests":[{"users":["P"]},{"users":["P","S"]}],"queued":false}
C steer-in-agent_end {"requests":[{"users":["P"]}],"queued":true,"isStreaming":false,"peek":["LATE"]}
D abort-during-stream {"requests":[{"users":["P"]}],"queued":true,"last":"aborted"}
E abort-during-tools {"requests":[{"users":["P"]},{"users":["P","S"],"aborted":true}],"queued":false,"transcriptUsers":["P","S"],"last":"aborted"}
F finishTurn-end {"requests":[{"users":["P"]}],"queued":true}
G parallel-tools one-at-a-time {"requests":[["P"],["P","S1"],["P","S1","S2"],["P","S1","S2","S3"]],"queued":false}
G parallel-tools all {"requests":[["P"],["P","S1","S2","S3"]],"queued":false}
H reset {"queued":false}
I continue-delivers-leftover {"requests":[["P"],["P","LATE"]],"queued":false}
J peek-one-at-a-time ["S1"]
K steer-during-prepareNextTurn(all) {"requests":[["P"],["P","S1"],["P","S1","DURING_PREP"]],"queued":false}
L custom-role-steer {"roles":[["system","user"]],"transcriptRoles":["system","user","custom-note","assistant"]}
```
(For readability, `aborted` fields with value false are omitted; the raw output can be obtained by re-running the script.)
