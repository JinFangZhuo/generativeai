# 018: Direction change: deploy on company servers, hand identity to the enterprise system, switch the engine to pi-agent-core, narrow the MVP

- **Status**: Confirmed (2026-11-28); for the priorities in decision 13, 019 inserts T33 after item 3 (2026-11-29); "no cross-repo" in decision 8 still applies to chat mode, and for cross-repo localization in task mode see 019; "using pi-coding-agent as the evaluation control" in decision 6 and "the Claude Code control is not in the MVP" in decision 12 are revised by 020 (2026-11-29: the control group becomes Claude Code connected to the same model)
- **Date**: 2026-11-28
- **Related**: proposal.md Section 1 (job-search signal), R3–R6, R10, R12–R14, Section 3 non-goals ("no integration with external ticketing, approval or operations systems"), S5, S9 / design.md 3.2, 3.6, 3.7, 3.10, 3.13–3.17, 5.1 / tasks.md T2–T5, T7–T11, T14, T16, T18–T21 / **supersedes** `014-pi-package-choice.md` / **revises** 001, 003, 004, 007, 008, 009, 010, 012, 013, 016 / annotates 005

> Once confirmed, the body of this record is not modified. To change the decision, write a new record and change this record's status to "Superseded by NNN".

## Background

On 2026-11-28, T2 (evaluation framework v1 and baseline) had been merged to main, but the Qwen baseline on dev-v1 had not been run yet, and T2 was still `[ ]` in tasks.md. The original plan's next step was T3 (permissions, confirmation and audit). On this day the author proposed a direction change and gave the MVP date: **present an MVP before 2026-12-15** (the interview date).

The author's judgment on authentication (verbatim):

> "For this project I don't want to design a dedicated authentication system... whether not logged in, or logged in without permission, after the model calls the corresponding tool and gets the result, it will be shown to the user... because the company's code and bug tickets are inherently bound to your enterprise identity, this directly reuses the enterprise's internal permission system, with nothing to manage ourselves, which also matches real usage scenarios in enterprises."

The discussion also checked the source of pi 1.5.1 (installed in the T2 workspace's `node_modules`; what was read is the compiled JS and the in-package docs); the conclusions are in "How pi works" below.

## Alternatives

### Deployment form

| Option | Pros | Cons |
|---|---|---|
| A client on employees' computers (like Claude Code) | Uses the employee's own tokens directly, no login needed, no server to maintain | 300GB-scale repositories and the company build environment cannot be set up on a laptop; no parallel tasks; the environment is not reproducible |
| **A web service on company servers (like Codex cloud, Devin)** | Uniform, reproducible environment, parallel tasks, code does not leave the machine room; the more common form in enterprises | Must know "who you are", so it needs to connect to the company's unified login; must handle isolation between multiple users |
| Hybrid: the agent on employees' computers, heavy work calls company systems | No server of our own needed | Both sides must be maintained; the author did not choose it in the end |

### Where shared content goes (skills, project experience, improvement proposals)

| Option | Pros | Cons |
|---|---|---|
| **Put into existing enterprise systems**: written as files in git repositories, changes go through PRs | Permissions, versions and review are provided by the repository, and the platform need not rebuild them | Query capability is limited by the repository |
| A shared service built by the platform | Convenient querying | Permissions and approvals must be managed ourselves, contradicting "no in-house authentication" |

### Which layer of pi the engine connects to

| Option | Pros | Cons |
|---|---|---|
| pi-coding-agent (original decision 014) | Tools, compaction, sessions, skills, MCP can all be used directly; customization can be done through extension hooks | The shape of compaction is fixed as "one summary + the tail kept verbatim"; session storage is hard-coded as JSONL files; the tools and compaction are not designed by us |
| pi-agent-core, while also referencing parts exported by coding-agent | We decide how the loop is assembled, and the tools that are hardest to get right can be reused | Whether these parts can be referenced on their own is unverified |
| **Pure pi-agent-core**: tools, compaction and sessions built in-house | All the execution strategies that affect the success rate are designed by us | We must write tools, compaction and sessions ourselves; the T2 runner must be rewritten; violates the original principle "capabilities pi already provides are not rebuilt" |

### Storage of sessions and tasks

| Option | Pros | Cons |
|---|---|---|
| JSONL only | Append-only, at most the last half-line is lost after a program crash, evaluation scripts can read it directly | Cross-session queries must scan all files |
| Database only | Convenient querying | Inconsistent with the format of evaluation trajectories, requires conversion |
| **JSONL as the source of truth, SQLite only as an index** | Gets both of the above | The sync between the index and the source files must be maintained |

## How pi works

Based on the pi 1.5.1 installed package. In the paths below, `core/` means `pi-agent-core/dist/`, `ca/` means `pi-coding-agent/dist/core/`, and `ca-docs/` means `pi-coding-agent/docs/`.

- **pi-agent-core** is about 1,400 lines in total; its main body is a two-level loop (`core/agent-loop.js:84-222`), and it only provides hooks: `transformContext`, `convertToLlm`, `prepareRequest`, `beforeToolCall` (can block with a reason), `afterToolCall` (can rewrite the result), `finishTurn`, `prepareNextTurn`, plus queues for steering and follow-up messages. It has no tools, sessions, compaction, skills or MCP. If the model output is truncated, all tool calls in that turn are judged as failed.
- **pi-coding-agent** creates core's `Agent` itself (`ca/sdk.js:252`), then forwards core's hooks as extension events: `context`, `tool_call`, `tool_result`, `turn_end` (`ca/sdk.js:277`; `ca/agent-session.js:377-403, 577, 594`). On top of this it also provides:
  - tools, about 3,100 lines of compiled JS;
  - compaction, about 1,200 lines;
  - sessions, about 1,500 lines;
  - skills and resource loading, about 1,400 lines.
- **Replaceable parts**:
  - Tools: same-named tools can be registered to override them (`ca-docs/extensions.md:2360`), and where they execute can be swapped via the `operations` parameter (`examples/extensions/ssh.ts`);
  - System prompt: can be replaced wholesale every turn;
  - The request body sent to the model: can be replaced wholesale.
- **Parts with a fixed shape**:
  - Compaction: extensions can only decide the summary content and the cut point (`ca/agent-session.js:2639-2684`);
  - Session storage: hard-coded as files, with no storage interface (`ca/session-manager.js:3, 795-814`); it can only be restored from external data through `SessionManager.inMemory(cwd, options, entries)` (`ca-docs/sdk.md:40`).
- **Parts neither layer can change**: the loop skeleton. This skeleton is written in core, so switching to core does not replace it either. The flows we need to design ourselves (ticket triage, the "reproduce → fix → verify" loop, delivery) are all outside the loop, driven by the orchestration layer, and not constrained by this skeleton.
- **pi-mcp** is an independent package whose only dependency is `cross-spawn`, and it can be used without coding-agent; it ships with `McpAuthRequiredError` and OAuth configuration.

Our choice (pure core) differs from the integration pi recommends (coding-agent); the reasons are in "Rationale" below.

## Decision

1. **Identity and permissions are handed to the enterprise system.** The platform does not build its own authentication, authorization chain or approval flow. The author's words: "hand identity and permissions to the enterprise system". Whether there is permission is judged by the enterprise systems (bug system, code repositories, model gateway) based on the employee's identity.
2. **Deployed on company servers, provided as a web service; the MVP supports only a single user.** The author confirmed the following statement ("1 means this"): the architecture is designed for "running on company servers"; the MVP is deployed on one machine, with no login and one fixed user; when multiple people need to use it, the company's unified login is connected, and login is used only to confirm "who you are", not for authorization. This supersedes the two choices made earlier the same day, "the client runs on employees' computers" and "a local web page".
3. **Shared content goes into existing enterprise systems.** Team skills and project experience are written as files in git repositories, with changes going through PRs; improvement proposals (RSI) also go through PRs. The author's words: "choose 1, put everything into existing enterprise systems".
4. **Heavy work is handed to existing company systems.** Large-scale code search and full builds and tests are all done by calling existing company systems through tools. The MVP simulates the test platform with Docker (the SWE-bench containers T2 already has), wrapped as one "run tests" tool, so that connecting real CI later only swaps this tool's implementation. (Proposed by AI; when choosing the deployment form, the author endorsed the direction of "heavy work on company servers".)
5. **Security keeps only "dangerous-operation interception + confirmation + audit".** The identity authorization part is removed. The author's words: "I agree with what you kept".
6. **The engine switches to pi-agent-core (pure core).** Tools, context compaction and sessions are implemented by this project; non-agent model calls still use pi-ai; MCP reuses pi-mcp. The author's words: "choose A". The rationale quotes the original sentence from the author's material (the author confirmed the quote):
   > "How memory is managed, how history is compacted, how task progress is saved, and which tools are allowed all affect whether the Agent can keep understanding the task, retain key evidence, and keep making progress after failures. Therefore these capabilities cannot simply copy the default strategies of a general-purpose Agent, but must be designed around enterprise tickets and R&D processes."

   **The project principle is revised accordingly** (confirmed by the author): the original "capabilities pi already provides are not rebuilt" becomes "**reuse pi's execution loop and model layer; tools, context compaction and sessions are implemented by this project, with pi's own Harness (pi-coding-agent) as the evaluation control**".
7. **Storage of sessions and tasks** (author decision, key points of the original text):
   - One JSONL file per session, append-only; one JSON file per task recording its state. These two kinds of files are the only source of truth.
   - SQLite is introduced in the MVP, but only as an index. The index contains metadata of tasks and sessions: id, repository, status, creation time, cost summary, file path, to support cross-session queries in the workbench.
   - SQLite must be fully rebuildable from the JSONL and JSON; for this a `rebuild-index` command is provided. The index records each source file's modification time and read offset, and syncs incrementally at startup. Every JSONL record carries `schema_version`.
   - Write order: write JSONL first, then update the index. An index update failure does not affect the task, and is made up at the next startup.
   - Offline evaluation analysis can query the JSONL directly with DuckDB, without going through SQLite.
8. **Chat mode is restored, with the scope narrowed to "single-repository code Q&A"** (author decision, key points of the original text):
   - No cross-repo or cross-service call-chain tracing. A prerequisite for doing it later is having a cross-service edge index first.
   - Reuses task mode's read-only tools: grep, read_file, and find_definition and find_references implemented with tree-sitter or ctags.
   - Each piece of evidence in an answer is written in the format `repo@commit:file:line`. The location an evidence citation refers to must appear in this session's tool results, validated by the program. Calls that cannot be resolved are marked "unresolved/external", and landing points must not be made up.
   - Evaluation: an in-house Q&A set of about 30 questions, each annotated with the `file:line` of the reference answer. There are three metrics: citation validity rate (computed automatically), answer hit rate, and citation support. Citation support is scored with an LLM as judge, first calibrated with human annotations.
   - Which work it takes time away from must be stated as a trade-off in the plan.
9. **Cordis is not used** (author decision). For replaceable capabilities only a TypeScript interface is kept, for example `Retriever { search(query): Hit[] }`, with grep as the only implementation; no framework is introduced.
10. **Both versions, long-term memory and self-improvement (RSI), go into the MVP, and one controlled experiment is run before 12.15.**
    - The author's first statement was "auto-written long-term memory is not in the MVP; experience distilled into AGENTS.md / Skills after human review is the MVP form of RSI", which was then changed to (verbatim): "do both the long-term memory and the self-improvement versions; also, the self-improvement version can use Trace to skill. Run it once before 12.15".
    - The self-improvement version follows Trace2Skill (arXiv 2603.25158, 2026-03). Its approach: first let the agent produce a batch of execution trajectories, then sub-agents analyzing successes and analyzing failures each propose improvements, which are finally consolidated and merged into one skill directory. The paper's experiments are on table QA, spreadsheets, visual QA and math, and **it has not been validated on code repair tasks**. This experiment tests exactly whether it transfers to code repair.
    - The distinction between the two versions (proposed by AI, not confirmed by the author):
      - Long-term memory: after each task finishes, the agent proposes memory entries online, which take effect automatically after a program check (the evidence must point to real trajectory records), without human review.
      - Self-improvement: after a batch of tasks finishes, trajectories are distilled offline into skills in the Trace2Skill way, which take effect after human review.
    - Evaluation protocol: evaluated sequentially, grouped by repository. The first N problems are used to accumulate experience, then testing is on problems not yet done in the same repository. Three-way comparison: no experience, long-term memory, self-improvement.
    - Leak prevention: entries containing specific file names or patch content are rejected.
    - Source of problems (proposed by AI, not confirmed by the author): of the 30 problems in dev-v1, only django has a dozen or so, and the other repositories have only 1–3 each, which is not enough. Therefore a separate experiment set is built from the django problems of SWE-bench Verified, sorted by issue creation time: the earlier segment is used for accumulation and the later segment for testing. Sorting by time avoids using "future fixes" to help "past problems". The size of the experiment set is decided in the plan, with a cost quote before the run.
11. **"Steering wired into the web page" is listed as a blocking item** (author decision). First do a half-day spike: send a message from the web page, confirm that it enters the agent's context before the next tool call, and write an automated test to pin this behavior down. core's `Agent` already has `steer()` (`core/agent.js:187`).
12. **What the MVP does not do.**
    - The author's words: "the MVP does not need to demonstrate the 'not logged in / no permission' flow; items 1, 2, 3 need not be done". Items 1, 2, 3 here refer to:
      - tokens are kept only on the tool side, not entering the sandbox or the model context;
      - "not logged in / no permission" as a standard return status of tools;
      - a local Gitea plus a simulated bug system returning 401 and 403 respectively.
    - In addition, the MVP also does not do:
      - cross-repo read-only;
      - small-model fine-tuning;
      - the Claude Code control;
      - multiple users and login.

13. **Priorities for the 12.15 MVP** (proposed by AI; the author replied "all confirmed"). When behind schedule, cut from the bottom up, and tell the author in advance:
    1. In-house tools, compaction and sessions on pi-agent-core;
    2. The "reproduce → fix → verify" repair loop, and the review page with evidence;
    3. Run the control baseline (dev-v1) with pi-coding-agent's own Harness;
    4. Trace2Skill self-improvement version;
    5. Long-term memory version;
    6. Three-way controlled experiment;
    7. Single-repository code Q&A, and the Q&A evaluation set.

## Rationale

- **Authentication and identity**: enterprise code and bug tickets are inherently bound to employee identity; reusing enterprise permissions is what real enterprises do, and the platform need not maintain another copy (see the author's words).
- **Deployment form**: the pain points the author described (300GB of code assets, company-specific build and test flows, tasks the team can share and track) all require heavy work to be done on servers. The MVP does a single user first, and the workload before 12.15 is similar to the employee-computer option.
- **Engine integration layer**: see the author's words quoted in decision 6. The source check shows that coding-agent can also customize most strategies through hooks, but the compaction shape and session storage are fixed, and the tools are not designed by us. The author chose to take all of these into our own hands. For this choice to hold up, evaluation must prove that the in-house parts are no worse than pi's own (see "Consequences").

## Consequences

- **Evaluation**: pi-coding-agent's Harness becomes the control group. T2's dev-v1 Qwen baseline is the control group's data, and therefore **must be run**. The experimental group is "core + in-house tools, compaction, sessions"; the two groups are compared pairwise on the same model and the same batch of problems.
- **Fallback** (proposed by AI, not confirmed by the author): if the in-house tools or compaction do worse than pi's own in the paired evaluation, by a gap beyond normal fluctuation, switch to parts exported by pi-coding-agent (tool factories such as `createReadTool`, compaction functions such as `compact`). Whether this is feasible must first be verified with an integration test that these parts can be handed to core's `Agent`.
- **T1/T2 code**: `createAgentSession` in engine-runner is replaced by assembling core's `Agent` directly; T2's interception extension is rewritten as `beforeToolCall`; the event conversion `convertPiEvent` is changed to connect to core's events. T2's frozen evaluation configuration becomes invalid, and the smoke test must be re-run.
- **Workload and time**: the in-house part of the MVP is estimated at 1,000–1,500 lines of TypeScript:
  - 3–4 tools: view, exact-replacement edit, bash, search;
  - compaction: no passing back of thinking content, masking old tool output with placeholders, keeping task progress;
  - sessions: JSONL plus a SQLite index;
  - adaptation of pi-mcp.

  Adding chat mode and the Q&A evaluation set, long-term memory, Trace2Skill self-improvement, and the three-way controlled experiment, **the likelihood of finishing everything to the acceptance criteria before 12.15 is not high**. Priorities must be set first, and when behind schedule, cut from the bottom up by priority.
- **The statistical power of the controlled experiment is limited**: if the test segment has only about 20 problems, each run once, a difference of less than a dozen or so percentage points between the two groups cannot be distinguished. The report must state this truthfully, and must not write "improved by X%" (consistent with proposal S13).
- **When moving to multiple users later**, the three items the MVP does not do (token custody, not-logged-in/no-permission status, simulated enterprise systems) become required again: the server must access enterprise systems on behalf of employees, and token custody and isolation become the security boundary.
- **Affected existing decisions** (after this record is confirmed, noted in each one's status line, with the body unchanged):

| No. | Handling | Reason |
|---|---|---|
| 014 | Superseded by 018 | The engine switches to pi-agent-core; "pi-ai for non-agent model calls" stays unchanged |
| 001 | Principle revised by 018 | "Capabilities pi already provides are not rebuilt" becomes the new principle in decision 6 |
| 007 | Tightened by 018 | Cordis is not used at all; only the TS interface is kept |
| 008 | Partly revised by 018 | The policy service is narrowed to dangerous-operation interception; centralized configuration of project policies (freeze periods, etc.) is to be redesigned; "rules are taken from `AGENTS.md` on protected branches" stays unchanged |
| 004 | Partly revised by 018 | Permissions are handed to the enterprise system; the approval flow is dropped |
| 009 | Partly revised by 018 | Automatic writing is deferred; the statement follows decision 10 |
| 010 | Partly revised by 018 | Cross-repo read-only is deferred; chat mode does only a single repository first |
| 012 | Partly revised by 018 | The MVP is single-user; service splitting, task leases, Redis rate limiting and quotas are deferred to the multi-user stage; "whether it can be safely re-run" still applies |
| 013, 016 | Partly revised by 018 | RSI proposals go through PRs, not platform approval tickets; the MVP form follows decision 10 |
| 003 | Partly revised by 018 | The main language is unchanged; the module list (policy service, approval) and the rationale about Cordis are outdated |
| 005 | Annotated | The unified engine interface is unchanged; the pi adapter is now based on core |
| 002, 006, 011, 015, 017 | Not affected | — |

- The project summary and the principle sentence at the top of **CLAUDE.md** are changed per decisions 1, 2, 6 after confirmation.

## Parts proposed by AI

On 2026-11-28, the author replied to the following items (verbatim): "all confirmed".

- Decision 4: heavy work is handed to company systems through tools; the MVP simulates the test platform with Docker.
- Decision 10: the way the long-term memory and self-improvement versions are distinguished; experiment problems built separately from the django problems of SWE-bench Verified, sorted by time.
- The scope for 12.15 already exceeds the margin (see "Consequences"); the author must set the priorities of the items.
- The fallback plan in "Consequences".
- The MVP slice (original bug discussion thread → localization → reproduction test → fix → verify loop → review page with evidence, compared pairwise with pi's own Harness). The author revised the chat-mode part of it with decision 8; the remaining items were not confirmed one by one.

## Erratum (appended 2026-11-28)

- **What was originally written**: the 009 row of the affected-decisions table in "Consequences" said "partly revised by 018: automatic writing is deferred; the statement follows decision 10".
- **What now prevails**: the final version of decision 10, i.e. the long-term memory version enters the MVP, and after each task finishes, memory entries are proposed online and take effect automatically after a program check, without human review. The statement "automatic writing is deferred" is void.
- **Basis**: decision 10 of this record (2026-11-28). The author's words: "do both the long-term memory and the self-improvement versions". This erratum was also agreed by the author (2026-11-28).
- **Constraints the author added the same day** (verbatim in the acceptance criteria of the long-term memory version task in tasks.md):
  - during evaluation, memory can be cleared, or a specified snapshot can be loaded, and each run must record the memory version used;
  - each memory entry must record its source (which task, which turn), can be traced, and can be deleted individually;
  - memory can only be summarized from the agent's own execution results, and must not directly copy the original ticket text.
