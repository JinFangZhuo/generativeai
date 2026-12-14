> **Status: design input, not yet incorporated into the specs.** Submitted by the author on 2026-12-01, with the original text archived below (the two images were submitted later on 2026-12-01: `ctx_composition.png`, `spine_before_after.png`; on the same day one piece of personal information was removed at the author's request). The current specs are still `design.md` 3.15.11 and pending item #17 of the T24 plan; incorporating this proposal must follow `docs/workflow.md` Section 4, changing from the most upstream layer down (decision record → design → tasks → plan). For the alignment analysis and the list of things to test, see `docs/plans/2026-11-29-T24-analysis/compaction-design-alignment.md`.
>
> Reference papers: Spine (arXiv 2610.37224), ReFold (arXiv 2610.07863), ACE (arXiv 2510.04618).

# ForgePilot context compaction design (Spine + ReFold + ACE)

Dec 1, 2026 · @Jimmy

## 0. Revisions under the caching premise (2026-12-02)

> This section rewrites the rules of the sections below on the premise that "the model supports prefix caching"; the original text below is kept, and where it conflicts with this section, this section prevails. The goal balances two things: **saving money**, and **not letting the context grow long enough to interfere with the model** (author 2026-12-02: "both need to be balanced"). Prices are parameters, defaulting to the qwen3.8-flash Beijing list prices: hit 0.1, miss 0.8, output 2.7 yuan / million tokens.

### 0.1 How caching is computed (live tests + docs)

- Bailian implicit caching: no markers needed; hits are by "the common prefix with earlier requests"; prefixes under 1024 tokens are not cached; hits are not guaranteed; the retention time is "uncertain". Explicit caching (`cache_control`) is mutually exclusive with implicit caching, valid for 5 minutes. Source: <https://help.aliyun.com/zh/model-studio/context-cache>.
- Under this project's configuration, pi-ai sends neither `cache_control` nor `prompt_cache_key` (`openai-completions.js` lines 557–570), so implicit caching is what applies; thinking content in the history is passed back verbatim as `reasoning_content` and does not change from turn to turn.
- Live test of qwen3.8-flash on 2026-12-02 (about 15k tokens, 5 requests, costing about 0.04 yuan):

| Request | prompt | Hit |
|---|---|---|
| First | 15,099 | 0 |
| Resent verbatim | 15,099 | 14,336 |
| Appended at the end | 15,120 | 14,336 |
| A middle segment replaced with a short result | 10,194 | 4,096 (only up to the position before the replaced part) |
| Appended again after the replacement | 10,215 | 9,984 |

Conclusion: **appending at the end hits almost entirely; wherever something in the middle is changed, that request pays full price from there on, and the next request can hit again.** Hit counts are rounded to blocks, and the last few hundred tokens do not hit.

### 0.2 Offline simulation (498 trajectories in the open-athena 131k group, `scripts/offline-compaction/cache_sim.py`)

Assuming the agent's behavior is unchanged (number of turns and outputs unchanged), only what stays in the context is changed. "Folding" uses phases inferred from bash commands in place of Spine's agent-declared sub-task boundaries; segments shorter than 3 steps are merged into the previous one, and short results are 150 tokens.

| Approach | Total cost with caching | Total cost without caching | Average context | Peak p95 | Requests over 64k |
|---|---|---|---|---|---|
| No compaction | 148 yuan | 878 yuan | 29,748 | 92,679 | 7.7% |
| Dedup only (replaced on entry) | 142 | 836 | 28,267 | 85,119 | 6.0% |
| Fold as soon as a sub-task ends | 80 | 325 | 10,515 | 41,216 | 0.2% |
| Fold + dedup | **77** | 312 | 10,061 | 38,879 | 0.1% |
| Fold only above 64k | 133 | 753 | 25,391 | 65,414 | 0.2% |

With coarser boundaries (merged only when shorter than 5 steps, short results of 300 tokens): fold + dedup 102 yuan, average context 17,119.

How to read it:
1. **Caching itself saves the most** (no compaction 878 → 148 yuan). On top of that, "fold as soon as it ends" saves about another half, and reduces the average context to about one third — both goals are taken care of.
2. **"Compress once it gets long" is the least cost-effective with caching**: it waits a long time before folding, and when it folds it changes a very long suffix at once.
3. Folding as soon as it ends changes only the segment that just ended and the latest step; the suffix is short, so the cache loss is small.
4. These are upper-bound estimates: they do not count the extra steps the agent takes due to information lost by folding (offline analysis Task 7 is to answer this), nor the cost of fetching back with read_history (Task 5).

### 0.3 Revised rules

1. **Context order: unchanging content first, changing content last.** System prompt + tool definitions → task goal and global constraints → long-term experience injected for this task (chosen at task start, not changed during the task) → history (folded short results + references, active task details) → **the current state goes in the last message**, updated each turn without touching what comes before. This replaces the order in Section 1.2 where "task goal and current state" is second and "relevant long-term experience" is last.
2. **Spine folding is done immediately when a sub-task closes**, not saved up until the context gets long. Only the segment that just closed is folded; earlier folded segments are not rewritten. The formula for whether folding pays off: folding once costs about `suffix length × (miss price − hit price)` extra, and then saves `(original length − short result) × hit price` per turn; turns to break even = 7 × suffix / (original length − short result) (at default prices). When folding as soon as it ends, the suffix is short, and it usually breaks even within one or two turns.
3. **Dedup is done when content enters the context**: when a new tool output is identical verbatim to an earlier one (by content hash), it is written directly as a reference "same as record R"; content already sent is not changed retroactively.
4. **Local second-pass compression is applied only to the newest content not yet sent** (for example, extracting and externalizing a log of tens of thousands of lines right when it is returned); active branches already in the context are not changed unless the whole segment is about to exceed the budget.
5. **Original text fetched back by read_history is appended at the end**, not inserted back at the original position.
6. **ACE experience is injected only once at task start**, and is not re-retrieved and replaced during the task.
7. Explicit caching is not used: implicit caching already hits, and explicit caching requires reuse within every 5 minutes, so it would expire during long test runs.

### 0.4 Not verified

- There is no data on how long implicit caching lasts before expiring (the live-test request interval was 2 seconds); whether hits occur after the agent runs tests for a few minutes must be checked with `cacheRead` in real runs.
- The simulation uses inferred phases, not boundaries declared by Spine; there is no data on whether the model opens and closes sub-tasks according to the protocol (adherence rate).
- The cost of information lost by folding and the frequency of read_history calls are not counted.

## 1. Overall approach and context composition

### 1.1 Core idea

When a Coding Agent fixes a bug, it usually goes through reproduction, localization, modification and verification. As the task progresses, code snippets, tool results, troubleshooting records and test logs keep accumulating in the conversation. This is a long-running task, and the whole process will certainly go through multiple context compactions. How the compaction strategy keeps the key necessary information is the crux of the design.

I referred to some fairly recent papers (202610), and when designing our compaction strategy introduced three techniques: Spine, ReFold, ACE:

Our approach is: **based on the current task, decide which processes stay expanded and which are folded (compressed) into short results (Spine); keep references to the original text for folded content (ReFold); then add long-term experience relevant to the current task, and assemble the next model input. (ACE, which has a bit of the idea of the RSI design)**

Three mechanisms are combined here:

| Mechanism | What it is responsible for in our approach | What finally enters the context |
| --- | --- | --- |
| **Spine** | Based on task structure, completion status and the current focus, distinguishes which processes need their details kept and which can be folded; finished sub-tasks are replaced by their results instead of the lengthy process | The necessary details of the currently active task, and short results of finished sub-tasks |
| **ReFold** | Keeps the corresponding storage references for folded history, so the model can fetch back the original text when needed; also borrows its mechanism of replacing duplicate content with references | Original-text references accompanying the short results, and evidence fragments fetched back on demand |
| **ACE** | Distills and revises reusable experience from execution history and feedback, for later tasks to refer to | A small amount of relevant long-term experience selected by the retrieval module |

**Spine and ReFold together serve compaction and continued execution of the current task; ACE provides cross-task reuse of experience.** The three do not process the history one after another: the short results produced by Spine-style folding and the ReFold-style recovery references form the same folding record; the experience maintained by ACE is another kind of input source.

### 1.2 Context composition after compaction

The figure below shows **the input of one model call after compaction**. The storage area is outside the input; only the selected short results, references, experience and fetched-back fragments enter the context, and the full archive and experience library are not loaded in their entirety.

![ForgePilot · The context of one model call](ctx_composition.png)

> System and tool definitions + task goal and current state + active task details + short results of finished tasks with original-text references + evidence expanded on demand + relevant long-term experience.

Of these, Spine mainly affects "active task details" and "short results of finished tasks"; ReFold mainly affects "original-text references" and "evidence expanded on demand"; ACE provides continually updated content for "relevant long-term experience".

### 1.3 Understanding it through one bug fix

Suppose a user reports: "When downloading a file, the progress bar stays at 0%, but the file eventually downloads successfully." The Agent splits the fix into several phases, and is currently in the third phase:

| Phase | Work done or to be done next | How it is handled during compaction |
| --- | --- | --- |
| ① Reproduce the problem: done | Actually download a file, confirm the download succeeds but the progress bar stays at 0% | Fold the operation steps and full output, keep only the reproduction conclusion |
| ② Check progress messages: done | Look at the backend send records and the browser receive records, confirm that this download's progress messages reached the frontend, with values increasing from 10% to 100% | Fold the process of checking logs and reading communication code, keep only the investigation conclusion and original-text references |
| ③ Check UI updates: in progress | Read the progress bar component, check whether the component state is updated after receiving progress messages, and whether the component still listens for messages after rebinding | Keep the currently relevant code, the latest debugging results and the hypotheses to be verified |
| ④ Modify and verify: not started | Modify the code based on the localization result, then confirm that the progress bar keeps updating during download | Keep as a to-do, not written as already done |

At this point the three mechanisms play the following roles:

- **Spine-style folding**: the first two phases have ended, so there is no need for the model to reread the full process every turn. They are replaced with short results: "Reproduced: the file downloads successfully, but the progress bar stays at 0%. Confirmed: this download's progress messages reached the frontend, so the next step is to check why the UI did not update." The third phase is still in progress, so the relevant component code and debugging details stay expanded.
- **ReFold-style lookback**: next to the short results, keep references pointing to original records such as "the browser progress message records for this download", instead of continuing to include the whole log. If the third phase needs to check "whether the received messages correspond to the current download task", the task ID in the messages and the related fragments are fetched back through the reference, without rerunning the earlier investigation.
- **ACE-style experience reuse**: from experience accumulated in past tasks, one applicable suggestion is selected: "After this component is rebound, check whether the subscription is re-registered."

So after compaction, what the model sees is not the whole bug-fixing history, but:

> The conclusions of the first two phases with original-text references + the code and debugging details needed for the current UI investigation + to-dos for the later modification and verification + one relevant piece of experience.

## 2. Spine: choosing the compaction scope based on task structure

Spine does not wait until the context grows long and then guess which messages belong to the same task; instead it **establishes task boundaries during execution, leaves a result at the end, and afterwards arranges the context by task state**. This differs from the common compaction approach of keeping the most recent N turns of conversation: whether to fold depends mainly on task state, not on how far a message is from now; multiple finished sub-tasks can be folded separately.

In concrete implementation, we split this process into three stages:

1. **Establish boundaries during execution**: constrain the Agent through the system prompt to use task tools, recording the start and end of tasks and which task each interaction belongs to, and submitting a short result at the end.
2. **Fold by boundary during assembly**: based on task state, replace finished processes with short results at the corresponding positions; still-active tasks and their ancestors keep the necessary details.
3. **Local re-compression when still over budget**: if the folded input is still too long, extract and dedup overlong material, and if necessary call the model to generate a targeted summary. This is a fallback strategy we add beyond the Spine mechanism.

### Establishing task boundaries with prompts and tools

Spine first uses the prompt to require the AI, while handling a task, to explicitly classify tasks, classifying tasks by message boundaries, and to output task status information, for example marking a task as close once it is done. For tasks already done, it also requires the model to output summary information for later replacement. That is, when compaction actually happens, there is no need to call the llm again on these fragments; only the summary information already output needs to be extracted.

Below is the relevant source of the official prompt.

> “All substantive work MUST take place within explicit SpineBranches.”
>
> Substantive work must take place within an explicit Spine task branch.
>
> “The active branch is the innermost unclosed `<spine_node>`.”
>
> The currently active branch is the innermost task node that has not yet been closed.
>
> “When the local outcome is complete or cancelled, close the branch with its result.”
>
> When the current work is completed or cancelled, the branch should be closed with its result.

The Harness maintains the task tree and the current node based on these calls: opening a sub-task enters the child node, interaction records are attributed to the current node, and closing returns to the parent node. Task boundaries are distinguished by message boundaries, and status information confirms whether folding is needed. **This requires every original message to be within the scope considered for folding or compression.** For example, system rules and user constraints are not within the scope and are not included in a task, so they are kept by default.

### Replacing processes with results by boundary

With task boundaries, status, and the short results submitted at the end, the program can decide what to send to the model next:

- **System prompt, task goal and global constraints**: kept, not deleted when some sub-task ends.
- **Tasks not yet finished and their parent tasks**: keep the necessary code, analysis and tool interactions.
- **Sub-tasks that have finished and can be folded**: at the sub-task's original position, the lengthy process is replaced with the `memory` submitted at close (a result summary for later work).

### When still too long, do local second-pass compression

An active branch may never end, or a single log in it may have tens of thousands of lines. In that case, after folding the finished branches, the input may still exceed the budget.

Here the system first does programmatic extraction, dedup and externalization of the overlong material; when semantic summarization is still needed, it then calls the model separately to compress this part.

**There is also a design philosophy here: we keep the details of the task in progress as much as possible, first trying to keep them in full; if the context is still too long, do light compression (programmatic extraction, dedup, externalization); and if it is really still too long, in the end I may still call the llm to compress it for you.**

### Context before and after

![Spine: fold by task boundary, then handle overlong content](spine_before_after.png)

## 3. ReFold: folded history and original-text lookback

In our approach, Spine has already determined **which tasks can be folded, and which short results replace them**. Borrowing from ReFold here mainly adds one thing: **keep original-text references for the detailed processes that were replaced, so they can be read back when needed.** There is no need to have the model judge the folding scope again, nor to regenerate summaries.

The combined flow is: **associate the original text based on Spine's task records → replace the detailed process with "short result + reference" → read through a tool when details are needed.**

### Associating original-text positions based on Spine's task records

**The whole execution process is recorded in the current session log, and every message or tool output has a record number.** A reference tells the model "which records of the current session the detailed content is in".

For example, task A's browser receive records and check results are in records 21–24. Spine already knows these interactions belong to A, so the program marks "original text: current session records 21–24" next to A's short result. This is like leaving a bookmark in the same log, with no need to copy the log separately, nor for the model to search the whole log.

### Replacing the detailed process with the short result and reference together

When assembling the next model input, the following replacement is made at task A's original position:

```
Before replacement:
Task A: the detailed process of reading the send code, querying browser logs, checking progress values...

After replacement:
Short result: this download's progress messages reached the frontend, with values increasing from 10% to 100%.
Original-text reference: current session records 21–24 (browser receive records and check results)
```

The short result directly uses the `memory` submitted by Spine; the reference is generated by the program associating existing records. **Spine itself can complete the branch replacement; ReFold-style lookback adds a recovery entry on top of it, rather than calling a model again to re-** (the original screenshot is cut off here)

### Fetching back through a read tool when details are needed

If it is later suspected "whether the received messages belong to the current download task", the Agent can use the history read tool we provide, for example:

```
read_history(record_ids=[21, 22, 23, 24])
```

The read tool reads the current session by default, takes records 21–24 out of the session log by number, and adds them to the context as a new tool result.

### Additional borrowing: replacing duplicate tool output with references

Besides adding a lookback entry for folded tasks, we can also borrow ReFold's dedup approach. For example, when the same unchanged code is read multiple times, later duplicate content can be changed to "same as record R1", keeping a readable R1 reference.

This and task folding are two separate things: **task folding reduces long processes that have already finished; dedup reduces identical material that appears repeatedly.** Associating references, replacement and exact dedup can all be done by the program; if the kept content is still too long and semantic summarization is needed, the model is called separately per the fallback strategy of the previous chapter.

## 4. ACE: reusable long-term experience

Spine and ReFold mainly help the Agent continue the current task; ACE focuses on: **in this investigation, modification and verification, what experience can help the next task?** It maintains a continually updated experience handbook (playbook), rather than keeping history logs long-term and calling them experience directly.

> This mechanism can really count as one way of implementing RSI. The author had been wondering how to implement RSI in the project, and unexpectedly added some RSI features while designing the compaction module.

ACE splits the process into three roles: **the Generator executes tasks using experience → the Reflector distills experience from results and feedback → the Curator incrementally organizes experience into the handbook.**

### Generator: executing tasks with existing experience

The Generator is the Agent that actually solves the problem; it takes the current task and existing experience as input, and outputs an answer or a tool execution process.

In ForgePilot, we design it to first filter by project, version and access permissions, then retrieve a small amount of relevant experience into the context. For example, on encountering "the message was received but the UI did not update", it can recall:

> For components with a rebinding lifecycle, check whether old listeners are cleaned up and new listeners are re-registered.

### Reflector: judging which practices are worth reusing based on actual feedback

The Reflector reads the task execution process, the experience used, and test or environment feedback, analyzes why it succeeded or failed, and proposes reusable experience.

Continuing the earlier example, suppose it is finally confirmed that "the listener was not re-registered after the component was rebound", and after the change the reproduction and regression verification also pass; the following can be distilled:

```
Applies when: progress messages have arrived, but the UI no longer updates after the component is rebound.
Investigation suggestion: check that old listener cleanup and new listener registration are paired.
Verification method: cover the scenarios of first binding, rebinding and continuously receiving progress messages.
Source: this localization record, the change patch and the test results.
```

This is the experience format we designed for the Coding Agent. If the tests fail or the evidence is insufficient, a failure lesson or a suggestion to be verified should be recorded.

### Curator: updating experience locally, rather than repeatedly rewriting the whole handbook

The Curator generates local updates based on the reflection results and the existing handbook, which are then merged by the program. ACE manages experience with independent entry IDs and records feedback such as an entry being helpful or harmful; its core is **accumulating and organizing entry by entry, avoiding the existing details being continually diluted by re-summarizing the whole handbook each time**.

In our design, if there is already experience on "checking subscription registration", the applicable conditions and source found this time are added to it, avoiding adding a nearly identical record; if later evidence shows it applies only to certain versions, its scope is limited or the old entry is disabled.

The updated experience is retrieved and used in later related tasks, and new execution feedback helps correct it again. We can run reflection and curation after the task ends or in the background, rather than blocking every tool call.
