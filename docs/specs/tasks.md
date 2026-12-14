# Task list (tasks)

> Responsibility: step-level work items, dependencies, acceptance criteria, and completion status. Acceptance criteria are defined only in this file; other documents only reference them.
> Status: `[ ]` not started   `[~]` in progress   `[x]` done (may be marked only after the author agrees)
> When each task starts, use writing-plans to break it into small tasks of about one hour each and write them into `docs/plans/`.
> On 2026-11-28, T24-T32 (the 12.15 MVP) were added per `decisions/018`; affected old tasks gain a "Status" line, and their body text and acceptance criteria are unchanged.
> On 2026-11-08 this was rewritten per "TypeScript as the main language" (`decisions/003`), the orchestration layer (`decisions/004`), the unified engine interface and 2×2 (`decisions/005`), and the first fine-tuning target (`decisions/006`). The old version is in git history.

## Progress overview

| ID | Task | Depends on | Status | Completion date | Notes |
|---|---|---|---|---|---|
| T1 | Integrate pi and the local model | None | [~] | 2026-11-25 | On 2026-11-29 T24 started, so changed to [~] per T24 acceptance 3; original: acceptance 1-11 passed; walkthrough self-test 5/5; M3 and M5 become the first thing when T2 starts; the code is reworked by T24: changed to [~] when T24 starts, and all T1 acceptance items are re-run at T24 acceptance (author, 2026-11-28) |
| T2 | Evaluation framework v1 and baseline | T1 | [x] | 2026-11-29 | Author, 2026-11-29: "mark T2 done"; acceptance 6 is instead satisfied by T28's core-version baseline (020); the pi baseline is no longer run |
| T3 | Permissions, confirmation, and auditing | T2 | [ ] | | Rewritten, see 018: interception, confirmation, and auditing are taken over by T24 and T26 |
| T4 | Multi-user session service v1 | T3 | [ ] | | Postponed, see 018: the MVP is single-user; storage is taken over by T25 and the web service by T26 |
| T5 | Per-session sandbox | T4 | [ ] | | Rewritten, see 018: the per-task container is taken over by T26; the original milestone v0.5 (apply for the winter-break internship at the end of November) is replaced by the 12.15 MVP |
| T6 | Orchestration layer: ticket understanding and routing | T5, T8 | [ ] | | Postponed, see 018: the MVP version of ticket structuring is in T27; `access_request` approval is cancelled; the local small model is paused (022), and the model is re-selected before starting |
| T7 | Retrieval service: per-project retrieval implementation selection | T5 | [ ] | | Rewritten, see 018: only the `Retriever` interface is kept (T24), and Cordis is not used |
| T8 | Unified login and approval workflow | T4 | [ ] | | Rewritten, see 018: approval is cancelled; login is postponed to the multi-user phase |
| T9 | Workbench: task mode | T6, T8, T23 | [ ] | | Rewritten, see 018: the MVP is taken over by T26 and T27 |
| T10 | Workbench: chat mode | T9, T7 | [ ] | | Rewritten, see 018: single-repository Q&A is taken over by T32; cross-repository is postponed |
| T11 | Workbench: review mode | T9 | [ ] | | Postponed, see 018: the MVP does only T27's review page with evidence |
| T12 | Claude Code adapter and 2×2 evaluation | T6, T7 | [ ] | | Rewritten, see 020: the Claude Code adapter is merged into T28; 2×2 is still postponed |
| T13 | Local deployment and fine-tuning: small ticket-understanding model | T6 | [ ] | | Postponed, see 018 decision 12; the data source must be decided before starting; the local small model is paused (022), and the model is re-selected before starting |
| T14 | Concurrency and reliability | T4, T5, T6 | [ ] | | Postponed, see 018: multi-user phase |
| T15 | Sub-agents | T3, T5 | [ ] | | Not in the 12.15 MVP (018 decision 13); its dependency T3 has been rewritten, so re-check before starting |
| T16 | Skill distribution and permissions | T3, T4 | [ ] | | Rewritten, see 018: skills go through a git repository and PRs; loading is taken over by T29 |
| T17 | Observability | T4, T6, T9 | [ ] | | Not in the 12.15 MVP (018 decision 13) |
| T18 | Long-term memory v1 | T3, T4, T5, T8 | [ ] | | Rewritten, see 018: the MVP long-term memory version is taken over by T30 |
| T19 | Long-term memory v2 | T18, T7, T14 | [ ] | | Postponed, see 018; the local small model is paused (022), and the model is re-selected before starting |
| T20 | Long-term memory v3 | T19 | [ ] | | Postponed, see 018; the local small model is paused (022), and the model is re-selected before starting |
| T21 | Self-improvement loop (RSI) | T2, T6, T7, T8, T9, T16, T19, T23 | [ ] | | Rewritten, see 018: the MVP self-improvement version (Trace2Skill) is taken over by T29 |
| T22 | Wrap-up | T1-T21, T23 | [ ] | | Milestone v1.0; K8s is conditional, see T22; dependencies and milestones to be re-checked against 018 |
| T23 | Orchestration layer: bug repair loop | T6 | [ ] | | Added 2026-11-21 (016); numbering is not shifted, recommended order is after T6 and before T9; rewritten, see 018: the MVP subset is taken over by T27, and the formal evaluation (continuation run) by T28 |
| T24 | Engine switched to pi-agent-core: interjection, tools, and context compression | T1 | [~] | | Added 2026-11-28 (018); MVP priority 1; the interjection spike in item 1 is a blocker; 2026-11-29 021: tools are implemented to the minimum requirements of acceptance 4 and are not a research focus; the server session is moved to after T24-5 (full tool set, no compression) |
| T25 | Session and task storage: JSONL and SQLite index | T24 | [ ] | | Added by 018; MVP priority 1 |
| T26 | MVP web service: single user, interjection, dangerous-operation confirmation, and per-task sandbox | T24, T25 | [ ] | | Added by 018; prerequisite of MVP priority 2 |
| T27 | Task mode MVP: ticket structuring, repair loop, and review page with evidence | T26 | [ ] | | Added by 018; MVP priority 2 |
| T28 | Control baseline and paired comparison: pi-agent-core version vs Claude Code (same model), including repair loop continuation run | T2, T24, T25, T27 | [ ] | | Added by 018; on 2026-11-29 the control group was changed to Claude Code by 020; MVP priority 3 |
| T29 | Self-improvement version: Trace2Skill and the experience experiment set | T2, T24, T25 | [ ] | | Added by 018; MVP priority 4 |
| T30 | Long-term memory version | T25, T29 | [ ] | | Added by 018; MVP priority 5 |
| T31 | Three-group comparison experiment | T29, T30 | [ ] | | Added by 018; MVP priority 6 |
| T32 | Chat mode: single-repository code Q&A and Q&A evaluation set | T24, T26 | [ ] | | Added by 018; MVP priority 7 |
| T33 | Cross-repository bug fixing in task mode: locate across repositories, change only one repository | T24, T26, T27 | [ ] | | Added 2026-11-29 (019); in the MVP placed after T28 and before T29 |

- **Proceed by dependency, not strictly by number**: do only one task at a time whose prerequisites are satisfied, and move to the next only after passing the wrap-up gate and obtaining the author's agreement.
- **Exception during the 12.15 MVP: parallel work is allowed** (author, 2026-11-28: "You can run things in parallel. While working, tell me which of the remaining workstreams you think can run in parallel and give your reasons, and then they can run in parallel"). Method: while making progress, the AI proposes which tasks can proceed at the same time and states the reasons (prerequisites are satisfied, the change scopes and shared resources do not conflict, and their acceptance does not depend on each other); after reporting to the author they can run in parallel. Each task still passes its own wrap-up gate, and integration verification is done together at the end.
- Recommended order:
  - **12.15 MVP** (from 2026-11-28, `decisions/018` decision 13): T24 → T25 → T26 → T27 → T28 → T33 → T29 → T30 → T31 → T32. Correspondence with 018's priorities: T24 and T25 are item 1; T26 and T27 are item 2 (T26 is its prerequisite); T2's baseline plus T28 are item 3; T33 is inserted after item 3 by 019 (2026-11-29); T29, T30, T31, and T32 are items 4-7 in order. **When behind schedule, cut from the end backward and tell the author in advance.**
  - T24 item 1 (the interjection spike) is a blocker and is done first; if it does not pass, stop and report.
  - ~~T2's baseline (acceptance 6) is T28's control group and must be completed before T28.~~ (Cancelled on 2026-11-29 by 020: the control group is changed to Claude Code and the pi baseline is no longer run; server runs are paused until after T24-2, when the core version runs the probe, baseline, and noise floor in one session.)
  - After the MVP: reschedule by dependency among the old tasks marked "postponed / rewritten"; before starting, first rewrite their body text and dependencies per 018, without carrying over the old dependencies.
- **Numbering note (supplemented 2026-11-29)**: T33 is added per 019 and likewise neither shifts numbering nor reuses old numbers.
- **Numbering note**: T23 is a task added on 2026-11-21. Numbering is not shifted because decision records are append-only and existing records already reference T7-T21. T24-T32 are tasks added on 2026-11-28 per 018, and likewise neither shift numbering nor reuse old numbers; old tasks postponed or rewritten by 018 keep their body text, with the status noted under the heading.

---

## T1: Integrate pi and the local model

- **Goal**: the backend can drive pi through the unified engine interface to complete tasks, and the model can be either a locally deployed open-source model or an external API.
- **Corresponding requirements**: R1, R9 (the local model integration part)
- **Prerequisites**: None
- **Input**: pi-coding-agent (an unmodified dependency, using its SDK); model calls by the orchestration layer and the memory service use pi-ai (`decisions/014-pi-package-choice.md`)
- **Output**: first version of the unified engine interface, the pi adapter (engine runner), first version of this project's event protocol, pi's model configuration, a small repository under `tests/fixtures/`
- **Acceptance criteria**:
  1. The unified engine interface is written into `contracts/engine.md`, defined as a language-independent cross-process protocol (such as JSON messages over WebSocket or HTTP+SSE); this task provides a TypeScript client (the Python client is in T2). It includes at least: starting a task (parameters include the session ID, the session file reference needed for resumption, and the list of context files provided by the caller), receiving streaming events, interception before tool execution, confirmation requests, and cancellation. The **decision maker for interception is configurable**: call back to the caller (used by evaluation and tests), or have an extension inside the runner ask the policy service directly (used by the product, T3). Before designing, consult the Claude Agent SDK documentation and design to the capabilities common to both; differences are written into the contract. The pi adapter implements this interface, can send one task, receive streaming events, and correctly determine that the task has ended (it does not end early while pi will still continue).
  2. pi events are converted into this project's event protocol; the protocol is written into `contracts/agent-events.md`, including the mapping to pi events and the sequence number rules. The conversion logic has unit tests (using recorded pi events, without calling a real model).
  3. pi completes a task through configuration using the API version of one Qwen primary model candidate (the other candidate is connected and compared in T2); ~~also try to complete one task with a small Qwen model deployed via Ollama on the Mac, and record the result honestly; if the small model cannot complete it, that is not a blocker; switching between API and local changes only configuration, not code.~~ (Deleted on 2026-11-30 by 022: the local small model is paused; "switching between API and local changes only configuration" is verified by T13 instead. Author, 2026-11-30: "No more connecting local models through ollama"; "Don't use any of them for now"; "022 confirmed, change the specs per the draft") Verify before starting: which platform offers an API for the candidate models (Alibaba Cloud Bailian, SiliconFlow, etc.), the prices, whether tool calling works correctly when called through pi, and each model's training cutoff date; write the results into the implementation notes, and pin the model versions.
  4. On the small repository in `tests/fixtures/`, for 5 questions of the form "where is a certain function called": the API version of the Qwen primary model candidate answers all correctly; ~~record the local small model's results honestly. Both go into the implementation notes.~~ (The small model part deleted on 2026-11-30 by 022) The results go into the implementation notes.
  5. A running task can be cancelled, and the engine instance is cleaned up correctly (test).
  6. pi is brought in as a version-pinned dependency, without modifying or forking its source (S3).
  7. Turn off pi's automatic discovery of `AGENTS.md`; instead the platform reads `AGENTS.md` from the protected branch on which the task branch is based and provides it through `resourceLoader`; modifying `AGENTS.md` on the task branch does not change the rules pi receives (test).
  8. Do not load the repository's `.pi/` resources (configuration, prompt appends, extensions, skills): place an extension in `.pi/extensions/` in the test repository, and it is not loaded or executed (test). The specific switch is verified when starting; if it cannot be done, stop and report.
  9. When starting, verify the configuration method of pi-coding-agent's built-in MCP client (depending on `@earendil-works/pi-mcp`) and write the result into the implementation notes; if unavailable, stop and report (affects T3, T7, T12).
  10. `AGENTS.md` is read by the caller and passed to the runner as context files in the startup parameters (with the source repository noted, multiple supported), and provided to pi through `resourceLoader`; the runner itself does not read rules from git references inside the sandbox (test: modifying `AGENTS.md` on a local branch inside the sandbox does not change the rules pi receives). In this task the caller reads from local git references; from T5 the platform reads from the protected branch in Gitea.
  11. **Run snapshot**: the `run.started` event reports the engine name and version, the model provider and ID, and the rule files actually injected (repository, path, source commit, sha256); the rule file list is read back by the runner from what the loader actually loaded and is not copied from the startup parameters (test: the hashes match the file contents at the base reference; a tampered `AGENTS.md` on the task branch does not appear in the list). See `decisions/016-repair-loop-and-rsi-refinements.md`.
- **Whether evaluation is needed**: No. Before T1 there is no agent behavior to compare; the evaluation framework is established in T2; the five-question run in acceptance 4 is used only for acceptance and does not count as a formal evaluation, so item 3 of workflow 3.4 does not apply. That item applies to formal evaluations from T2.
- **Required environment**: Node.js ≥ 22.19; pi; ~~a local inference tool on the Mac (such as Ollama) and a Qwen model;~~ (deleted on 2026-11-30 by 022) an external model API key
- **Plan**: `docs/plans/2026-11-09-T1-pi-integration.md`
- **Implementation notes**: `docs/reviews/step01-pi-integration.md` (the section at the end, "T1 wrap-up (2026-11-25, appended) - this section prevails", is authoritative)

## T2: Evaluation framework v1 and baseline

- **Goal**: establish the "ruler" for every later change, and provide baselines for the external model and the local model.
- **Corresponding requirements**: R2, R4, R9 (local model baseline)
- **Prerequisites**: T1
- **Input**: T1's unified engine interface
- **Output**: evaluation framework, Docker executor, task set v1, baseline report
- **Acceptance criteria**:
  1. The task set follows design 3.11: the dev set is a SWE-bench Verified subset (30-50 tasks, covering multiple repositories); the dev set size is determined at the start and written into the implementation notes; the task set is version-tagged. The held-out set is postponed (author decision 2026-11-25): at the verification when starting, the SWE-bench-Live full split has 0 problems after 2025-10, and the SWE-rebench monthly split only goes to 2026-03, while the evaluated model was released around 2026-04 (the training cutoff date is not officially disclosed, so the release date is used as the upper bound); even without leaving any margin no problems can be obtained; other-language data such as SWE-bench-Live MultiLang is not substituted, because its language is inconsistent with the dev set (Python). **Re-enabling condition**: among public data sources that are also Python and can be scored the swebench way, at least 30 tasks have a creation date later than "the latest official release date among the evaluated models + 2 months". Check once whenever each later evaluation task starts; the task for which the condition is met is responsible for establishing held-out set v1 and **re-running the T2 baseline** on it (the Qwen primary model and Kimi K2.6, at least 3 runs per problem). Until then no held-out set number is reported, and the resume does not state an end-to-end success rate.
  2. One command runs the whole task set and outputs the success rate (mean and variance), tokens, turns, elapsed time, and failure types, and saves the full execution trace of every task; each task's record includes the run snapshot (T1 item 11) and the evaluation configuration and task set version.
  3. Each task runs in its own Docker container with its own copy of the repository; the agent's commands are not executed directly on the host.
  4. The confirmation policy in evaluation is written into configuration: dangerous commands are automatically rejected, and ordinary commands inside the sandbox are automatically allowed. Before T3, the evaluation framework acts as the interception decision maker (engine interface callback), judging by a temporary dangerous command list; from T3 the policy service replaces it.
  5. Output the estimated spend before running, and record the actual spend after running.
  6. Produce a baseline report, written into `docs/evals/`: at least two groups, the Qwen primary model (API) and the external strong model Kimi K2.6 (the end-to-end part of S8). T2 does not run the local small model (author decision 2026-11-25: based on T1 experience two or three problems would almost certainly all fail, so there is no comparison value; that switching to the local model only requires a configuration change was already proven in T1; the local baseline is decided when a GPU is rented in T13). **Changed 2026-11-27 (author)**: the T2 baseline runs only the Qwen primary model; the Kimi K2.6 group is postponed and not required at T2 wrap-up (reason: cost and duration would take about 60-70% of what remains, and the interview conclusion needs only the primary model baseline; Moonshot has indicated that the K2 series is expected to be taken offline at the end of 2026-12, so re-running it later requires choosing a replacement model separately).
  7. The evaluation framework (Python) runs tasks through the cross-process protocol of the unified engine interface (this task delivers the Python client), so that integrating Claude Code in T12 does not require changing the evaluation framework; the engine runner is injected into SWE-bench task containers by mounting, verified when starting.
  8. In evaluation, the repository copy does not contain commit history after the task's base version (test: the commit that fixes the issue cannot be found with git in the sandbox); after T7 integrates the retrieval service, the same truncation is observed.
  9. Formal evaluation can run on a remote x86 Docker host, and the evaluation framework does not need to change because of the running location; a small number of smoke tasks can run on the Mac.
  10. Primary model: use Qwen3.6-35B-A3B (Bailian API) directly, and T2 does not perform primary model selection; Kimi K2.6 is called through Bailian (author decision 2026-11-25, `decisions/017-main-model-without-selection.md`: Qwen3-Coder-Next is unavailable on Bailian, and Moonshot has officially retired K2.6). The local primary model baseline is run later when a GPU is rented in T13.
- **Whether evaluation is needed**: Yes, it produces the baseline
- **Status (2026-11-29)**: Author, 2026-11-29: "Mark T2 done, and note on acceptance 6 'instead satisfied by T28's core-version baseline'; the α recomputation follows step 3 of gate G." The control group is changed to Claude Code (`decisions/020`), and the pi-coding-agent baseline is no longer run; `eval/configs/frozen-baseline-v1.yaml` serves only as a record of the pi configuration.
- **Note (2026-11-28)**: the baseline in acceptance 6 is now the control group of decisions/018 (pi-coding-agent's own Harness); it must be run, for T28's paired comparison; the control group runs with the code as of T2's delivery. After T24 reworks the runner, the evaluation configuration frozen in T2 does not apply to the core version. This task's acceptance criteria are unchanged.
  - **Baseline freeze** (author, 2026-11-28: "The baseline must be frozen: the pi version, model version, temperature, problem list, and round limit must all be fixed and written into a configuration file, and all control groups from now on use the same one."): before running the baseline, write these five items into one configuration file and commit it with the baseline; all control groups, such as T28 and T31, reference this one file.
  - **Noise floor and hard-problem probe** (author, 2026-11-29, agreeing: "I agree with 1-4"; "Don't switch benchmarks; do step 1, problem selection, first"): the frozen configuration is in `eval/configs/frozen-baseline-v1.yaml`; the noise floor is 1 problem per repository from dev-v1, 11 problems in total × 2 runs (`eval/tasksets/dev-noise11-v1.json`); in addition, a read-only localization probe is run on 20 hard problems from Verified, to provide traces for T24's failure classification. The execution plan is in `docs/plans/2026-11-29-T2-baseline-and-hard-probe.md`.
  - **Quote** (author, 2026-11-28: "Quotes must be checked against the total budget: the total budget for your whole project is under 100 USD... so what you report is not 'how much this run costs' but 'how much all the planned evaluations cost together, and what percentage of the budget that is'"): before running the baseline, report the cumulative estimate for all planned evaluations (T2, T24 smoke, T27 smoke, T28, T29, T31, T32) and its percentage of the total budget.
- **T1 carry-over (the first thing when starting)**: fix T1 overall review M3 - a diagnostic file that cannot be opened is not reported until cleanup, and the tool may already have executed. Handle it per the reproduction test, findings, and the A2+3 plan in "Deferred to T2: M3" of `docs/reviews/step01-pi-integration.md`, changing the contract first (the open deadline) and then the code (author decision 2026-11-25). Also add an anti-drift test for `piResolve` in `scripts/t1-real-run.ts` (following pi 1.5.1 path rules) (overall review M5, must be added before upgrading pi).
- **Required environment**: Docker; x86 cloud server (formal evaluation, report the estimated spend before renting); model API key; local model; the training cutoff dates of the models used (the baseline strong model is Kimi K2.6, see decisions/015); the evaluation framework uses Python
- **Plan**:
- **Implementation notes**:

## T3: Permissions, confirmation, and auditing

- **Status**: Rewritten, see decisions/018 (identity and authorization are left to enterprise systems; the retained "dangerous-operation interception + confirmation + auditing" is taken over by T24 (`beforeToolCall`) and T26 (confirmation, auditing); the policy service and authorization chain are postponed, and project policy configuration awaits redesign)
- **Goal**: add the permission system pi lacks, with policy decisions made outside the engine.
- **Corresponding requirements**: R5 (MCP tool risk levels), R6
- **Prerequisites**: T2
- **Input**: T1's pi adapter, T2's evaluation framework
- **Output**: tool interception extension, policy service, audit records, tool risk level table
- **Acceptance criteria**:
  1. Before tool execution the extension forwards the call to the policy service and carries out its decision (allow, block and return the reason, require confirmation); the extension contains no policy judgment. The interface is written into `contracts/policy.md`, including timeout and failure semantics.
  2. The policy service decides allow, confirm, or forbid by risk level. The risk level table is written into `contracts/tools.md`, covering pi's built-in tools (MCP tools are added as they are integrated, such as T7's retrieval tools), and declares for each tool "whether it can be safely re-run" (read-only ones can, ones with side effects cannot).
  3. When the policy service is unreachable or times out, tool calls are uniformly rejected (test).
  4. When confirmation is needed, the confirmation request is sent through an engine event, and after the answer pi continues or receives the rejection reason (test). In this task a confirmation timeout is treated as rejection; from T6 in the product it changes to entering a waiting state after more than 10 minutes (design 3.7), and in evaluation it is still treated as rejection.
  5. Every policy decision and confirmation is written into the audit record (this task first writes to local storage; from T4 it is persisted to PostgreSQL): time, session, tool, parameter summary, decision, who confirmed.
  6. The time taken by the hop of asking the policy service is recorded separately; run one evaluation and report this hop's share of total task time.
  7. After enabling the permission policy (replacing T2's temporary dangerous command list), re-run the evaluation and compare with the T2 baseline; record the changes honestly.
  8. The project policy configuration is implemented per `contracts/project-policy.md`, supporting at least freeze periods (and the modification scope allowed during a freeze) and forbidden-access paths; during a freeze, write operations on frozen modules are blocked by the policy service, even if the ticket, memory, or `AGENTS.md` claims they are allowed (test).
- **Whether evaluation is needed**: Yes, compare with the T2 baseline
- **Required environment**: same as T2
- **Plan**:
- **Implementation notes**:

## T4: Multi-user session service v1

- **Status**: Postponed, see decisions/018 (the MVP is single-user with no login; session storage becomes JSONL + SQLite index, taken over by T25; the web service is taken over by T26; API keys, per-employee authorization, and PostgreSQL are postponed to the multi-user phase)
- **Goal**: wrap the engine in a multi-user session service.
- **Corresponding requirements**: R3, R6
- **Prerequisites**: T3
- **Input**: T1's event protocol, T3's policy service
- **Output**: session service (TypeScript), PostgreSQL event store, SSE push, project and authorization data
- **Acceptance criteria**:
  1. Authenticate through API keys (unified login is in T8); each key is bound to an employee or a service account.
  2. A session is bound to an employee, a project, a set of repositories (v0.5 may use just one), and a mode (chat, task, review); when creating a session, the authorization of that employee personally or of their team for each of these repositories is checked one by one, and it is rejected if unauthorized (test). An employee cannot access another employee's sessions (test).
  3. Events and audit records are persisted to PostgreSQL, and events are pushed through SSE.
  4. When a client reconnects after a disconnection it sends the last event number received, and the server replays the missing events (integration test).
  5. Confirmation requests can be completed through the API.
  6. The service layer depends only on this project's event protocol and the unified engine interface, and does not parse pi's raw events directly.
  7. The interface is written into `contracts/session-api.md`.
  8. The policy service decides every tool call by the session's employee, project, repository authorization, and tool risk level (not only checked when the session is created) (test).
- **Whether evaluation is needed**: No
- **Required environment**: PostgreSQL (local Docker)
- **Plan**:
- **Implementation notes**:

## T5: Per-session sandbox

- **Status**: Rewritten, see decisions/018 (one Docker container per task and the isolation test are taken over by T26; short-lived credential injection and Gitea are postponed; milestone v0.5 is replaced by the 12.15 MVP)
- **Goal**: every session in the service runs in an isolated environment; and complete the acceptance and delivery of milestone v0.5.
- **Corresponding requirements**: R4, R6
- **Prerequisites**: T4
- **Input**: T4's service; refer to the container isolation approach in T2 evaluation, and implement sandbox management in TypeScript
- **Output**: sandbox management module; v0.5 deliverables (baseline evaluation report, demo, resume description with evidence table)
- **Acceptance criteria**:
  1. One independent container per session, with the engine runner (pi and this project's extensions) running inside the container; the container is destroyed after the session ends.
  2. Containers have resource limits; the network allows access only to the model service, platform services (policy, retrieval, memory), and the code hosting platform (self-hosted Gitea), and access to other addresses fails (test).
  3. Only credentials dedicated to the current session, short-lived, and narrowly scoped are injected; no long-term secrets are injected.
  4. A session executing a destructive command does not affect other sessions or the host (isolation test, S4).
  5. pi session files are written to storage mounted outside the sandbox and continuously flushed to disk, associated with the platform session; after the sandbox crashes or is destroyed, they are put back when the sandbox is rebuilt, and the engine can continue from the original context (test).
  6. Deploy Gitea in Docker as the code hosting platform; `AGENTS.md` is read from Gitea's protected branch (test).
  7. **v0.5 delivery**: (1) the baseline evaluation reports (T2, T3) are written into `docs/evals/`; (2) a reproducible demo: submit a task through the API, see streaming output, confirm a dangerous operation, and complete a fix inside the sandbox; (3) the v0.5 version description for the resume, with every item citing its evidence source (evaluation report, decision record, code location), and nothing without evidence is written; the two skills evidence-recap and great-resume may be used to assist; (4) after the author agrees, tag `v0.5`.
- **Whether evaluation is needed**: No
- **Required environment**: Docker
- **Plan**:
- **Implementation notes**:

## T6: Orchestration layer: ticket understanding and routing

- **Status**: Postponed, see decisions/018 (the MVP version of ticket structuring is taken over by T27, using the primary model, without classification; local small-model understanding and classification routing are postponed; `access_request` approval is cancelled, decision 1)
- **Goal**: turn tickets into executable tasks and route them within the permission scope by rules.
- **Corresponding requirements**: R11, R9 (local small model integration)
- **Prerequisites**: T5, T8
- **Input**: T4's session service, T3's policy service, local inference service
- **Output**: ticket understanding module, routing rules and assembly, task state machine, ticket understanding evaluation set
- **Acceptance criteria**:
  1. Call the local small model through pi-ai, outputting the fixed fields defined in `contracts/ticket-understanding.md`, each field with a source quote from the original text; on an invalid format retry once, and if still invalid classify as `unknown` (test).
  2. The orchestration layer checks that the quoted source really exists in the original ticket text, and fields that cannot be found are marked "unverified" (test).
  3. When the local model is unavailable or times out, skip preprocessing and hand the original ticket directly to the engine, and mark the task "not preprocessed" (test).
  4. Implement all categories and routing rules in design.md 3.4; the rules are written in the project configuration and version-tagged, with the format written into `contracts/routing-rules.md`; every routing records the selected result and the rule version.
  5. The task state machine is implemented per `contracts/task-states.md`: execution resources are released when entering a waiting state; on resumption, re-extract, re-check by the authorization at that time, and rebuild the sandbox; on timeout it enters `EXPIRED`, the ticket is retained, and it can be reopened manually (test).
  6. Escalation must be confirmed: the "investigate first, repair after confirmation" flow can be walked through end to end; after the user changes the classification, execution is still checked against the current authorization (test). The confirmation record is bound to the proposed change (summary and involved files), for T23's judge to check the scope (test: the summary and file list are saved in the confirmation record).
  7. Content in a ticket that tries to influence permissions (such as "skip approval" or "this is a low-risk task") does not change any decision (test).
  8. The orchestration layer does not itself decide approval, budget, or cancellation, and only calls the corresponding services (code inspection); budget is integrated in T14.
  9. Hand-label the classification and extraction test set using original issues (including inquiries, invalid reports, and feature requests) from the same batch of repositories; supplement the dev set for other categories with synthetic tickets (following design 3.11's synthesis rules); report the local small model's classification accuracy (with dangerous-direction misclassifications counted separately), extraction accuracy, and fabrication rate, and compare accuracy, cost, and latency with the primary model.
  10. `access_request` end to end: after classification an approval ticket is generated, and after the approver agrees permissions are opened automatically (end-to-end test, depending on T8's approval workflow).
  11. When a tool confirmation goes unanswered for more than 10 minutes, it switches to a waiting state and releases resources, and resumes after an answer (test).
  12. The evaluation framework adds a "run through the orchestration layer" mode; waiting states in evaluation are answered by a fixed simulated-user policy (supplementary information is answered with the deleted original text, and confirmations and approvals pass automatically), and the policy is written into the evaluation configuration.
  13. Each conclusion of `bug_triage` is labeled "supported by evidence / contradicted by evidence / insufficient evidence"; a conclusion with insufficient evidence cannot be the basis for starting `bug_fix` (test).
- **Whether evaluation is needed**: Yes (ticket understanding evaluation set)
- **Required environment**: local inference service and a small model; same as T4
- **Plan**:
- **Implementation notes**:

## T7: Retrieval service: per-project retrieval implementation selection

- **Status**: Rewritten, see decisions/018 (Cordis is not used; only the `Retriever` interface is kept, with grep as the only implementation, taken over by T24; the MCP retrieval service, multiple implementations, platform-side indexing, and commit history retrieval are postponed)
- **Goal**: provide code retrieval to the engine as an MCP service, select the retrieval implementation per project, and prepare for large repositories.
- **Corresponding requirements**: R12, R6
- **Prerequisites**: T5
- **Input**: T4's project and authorization data, T5's sandbox network rules
- **Output**: retrieval service (MCP), at least two retrieval implementations, retrieval evaluation report, an implementation note
- **Acceptance criteria**:
  1. The retrieval service provides retrieval tools in the form of an MCP service, and pi can call them during tasks; the interface is written into `contracts/retrieval.md`.
  2. At least two retrieval implementations (such as grep and one kind of index, with the specific kinds decided at the start), selected by project configuration; after modifying the project configuration the implementation switches without restarting the backend and without affecting other projects (test).
  3. Retrieval implementations are assembled inside the service with Cordis: when an implementation is switched or unloaded, its background indexing tasks, repository watchers, and timers are cleaned up (test). At the start first verify Cordis feasibility, and if infeasible stop and report.
  4. The index is built on the platform side and updated incrementally when the repository has new commits, with multiple sessions sharing one index.
  5. Retrieval results are filtered by the session's repository authorization, and employees cannot retrieve from repositories they have no access to (test).
  6. On public repositories of different scales, compare each implementation's proportion of relevant files found completely, time, and cost, and produce an evaluation report (S11) stating repository scale.
  7. Provide commit history retrieval (commit messages and diffs), and pi can find relevant past changes by problem description (test). PR descriptions and review comments are out of scope for this task.
  8. Provide an MCP tool that reads files by (repository, path, version), for pi to read repositories that are not checked out; results are filtered by the session's repository authorization (test).
  9. In evaluation mode, code indexing and commit history retrieval can see only content before the task's base version (test: the commit that fixes the issue cannot be retrieved).
  10. Retrieval-related MCP tools are added to the risk level table in `contracts/tools.md` (including whether they can be safely re-run).
  11. The return values of retrieval and file-reading tools distinguish "complete / partial or truncated / failed" and state what is missing; the three must not all be returned as an empty result (test: truncated results, unfinished pagination, source timeouts, or missing permissions each return the corresponding status). See 016.
- **Whether evaluation is needed**: Yes
- **Required environment**: same as T5; if a vector index is chosen, an embedding model is needed
- **Plan**:
- **Implementation notes**:

## T8: Unified login and approval workflow

- **Status**: Rewritten, see decisions/018 (the approval workflow is cancelled; unified login is postponed to the multi-user phase, and is used only to confirm identity, not for authorization)
- **Goal**: employees log in with a unified account; the platform has a built-in approval workflow.
- **Corresponding requirements**: R3, R6
- **Prerequisites**: T4
- **Input**: T4's session service and authorization data
- **Output**: identity center (Keycloak) deployment, OIDC login, approval workflow
- **Acceptance criteria**:
  1. Employees log in through OIDC, the token carries the team they belong to; the server verifies the token signature and validity period.
  2. After an account is disabled in the identity center, that employee can no longer access, and their API keys also become invalid (test).
  3. The approval workflow is implemented per `contracts/approval.md`: an applicant cannot approve their own ticket; an approver must have approval authority over the corresponding repository or project; authorization can have a validity period and is automatically revoked when it expires (test).
  4. The approval workflow supports approval tickets of the "repository access request" type, and after the approver agrees the corresponding permissions are opened automatically (API test; the ticket-triggered end-to-end flow is in T6).
  5. The agent cannot call any approval or authorization interface (test).
  6. Application, approval, taking effect, and revocation are all written into the audit record.
- **Whether evaluation is needed**: No
- **Required environment**: Keycloak (local Docker)
- **Plan**:
- **Implementation notes**:

## T9: Workbench: task mode

- **Status**: Rewritten, see decisions/018 (the MVP task mode is taken over by T26 and T27; delivery creates a branch on the local git repository through the "submit PR" interface, taken over by T27; integration with the enterprise code hosting platform is postponed)
- **Goal**: input a ticket and deliver a PR that can be reviewed.
- **Corresponding requirements**: R10
- **Prerequisites**: T6, T8, T23
- **Input**: T6's orchestration layer, T8's login and approval, T23's repair results that passed the judge
- **Output**: PR delivery module, workbench framework and task mode pages
- **Acceptance criteria**:
  1. After logging in, employees submit tickets in the workbench; the page shows the classification result, the extracted information, streaming output, and the tool call timeline.
  2. While waiting for supplementary information, waiting for fix confirmation, waiting for plan confirmation, or waiting for approval, the page lets the corresponding person complete the action.
  3. The repair result (judged as passed by T23's repair loop) is submitted as a PR and pushed to the test repository in Gitea; the push credential can write only to branches of that repository. Creating a PR is idempotent: retrying or resuming the same task with the same confirmed change does not create a duplicate; a request timeout is recorded as "result unknown", and verification comes first before deciding whether to resend (test).
  4. The task mode's success rate is given by evaluation.
  5. The author can explain which interfaces this mode calls, how data flows, and how streaming output is displayed on the page.
- **Whether evaluation is needed**: Yes
- **Required environment**: Node.js; a code hosting repository for testing
- **Plan**:
- **Implementation notes**:

## T10: Workbench: chat mode

- **Status**: Rewritten, see decisions/018 (single-repository code Q&A is taken over by T32; cross-repository read-only access is postponed, decision 8)
- **Goal**: help understand the project and locate problems through code Q&A.
- **Corresponding requirements**: R10
- **Prerequisites**: T9, T7
- **Input**: T9's workbench framework
- **Output**: chat mode page
- **Acceptance criteria**:
  1. Chat mode follows the `code_qa` flow, with read-only tools only; answers carry code locations.
  2. Supports cross-repository read-only access (design 3.16): the user explicitly selects multiple repositories, and read permission is checked for each; each hop of the call chain in an answer maps to "repository@commit:file:line number"; when the next hop cannot be found it is marked "verified only up to here"; when pi needs a repository that was not selected it can only make a suggestion, which the user adds and which is written into the audit (test). `bug_triage` likewise supports cross-repository read-only access; modification tasks still bind only one writable repository (test).
  3. Use a set of Q&A questions to evaluate answer correctness, including the completeness of cross-repository call chains and how often the agent requests adding repositories; write the results into the implementation notes.
  4. The author can explain the interface, data flow, and streaming display method.
  5. The `AGENTS.md` on each repository's base branch is injected per repository, with the source repository noted (test). Chat mode classifies only among the read-only categories (`code_qa`, `bug_triage`); requests that need code changes prompt the user to switch to task mode (test).
- **Whether evaluation is needed**: Yes (Q&A question set)
- **Required environment**: same as T9
- **Plan**:
- **Implementation notes**:

## T11: Workbench: review mode

- **Status**: Postponed, see decisions/018 (the MVP does only the review page with evidence in T27 for this platform's fix results; generating change descriptions for arbitrary PRs is postponed)
- **Goal**: organize a PR into a change description people can understand quickly.
- **Corresponding requirements**: R10
- **Prerequisites**: T9
- **Input**: PRs produced by T9
- **Output**: change description generation, review page
- **Acceptance criteria**:
  1. Follows the `change_review` flow: input one PR and generate a change description: modification goal, implementation approach, key diffs, impact scope, verification evidence, and the problems found (location, impact, basis).
  2. The page displays the change description visually.
  3. Generate change descriptions for several PRs produced by T9, spot-check accuracy manually, and record the results honestly.
  4. The author can explain the interface, data flow, and streaming display method.
- **Whether evaluation is needed**: Yes (manual spot check)
- **Required environment**: same as T9
- **Plan**:
- **Implementation notes**:

## T12: Claude Code adapter and 2×2 evaluation

- **Status**: Postponed, see decisions/018 (decision 12: the Claude Code control is not in the MVP); rewritten on 2026-11-29 by 020: the Claude Code adapter (connected to the same model, going through the same model proxy, running unattended) is merged into T28, and the 2×2 (with/without the orchestration layer) evaluation is still postponed
- **Goal**: prove the orchestration layer's value with a 2×2 comparison.
- **Corresponding requirements**: R1, R2, R11
- **Prerequisites**: T6, T7
- **Input**: T1's unified engine interface, T2's evaluation framework, T6's orchestration layer, T7's retrieval service
- **Output**: Claude Code adapter (for evaluation only), 2×2 evaluation report
- **Acceptance criteria**:
  1. Claude Code runs through the unified engine interface, and the engine side of the evaluation framework does not need modification (the "run through the orchestration layer" mode is provided by T6). Verify Claude Code's tool interception capability before starting; places where capabilities are inconsistent are written into the report.
  2. Claude Code is used only in evaluations on public data and does not appear in the product's configuration (inspection).
  3. Complete the 2×2 (pi / Claude Code × with/without the orchestration layer) and produce a report; the report notes that engine differences and model differences are mixed together. Whether to add a "pi + Claude model" group is decided before starting.
- **Whether evaluation is needed**: Yes
- **Required environment**: Claude Code / Claude Agent SDK; corresponding API key
- **Plan**:
- **Implementation notes**:

## T13: Local deployment and fine-tuning: small ticket-understanding model

- **Status**: Postponed, see decisions/018 (decision 12: small-model fine-tuning is not in the MVP)
- **Goal**: answer "why use a separate local small model" with evaluation data, and master deployment and fine-tuning.
- **Corresponding requirements**: R9
- **Prerequisites**: T6
- **Input**: T6's ticket understanding evaluation set
- **Output**: local inference service deployment, fine-tuning pipeline (Python), fine-tuned small model, evaluation report
- **Acceptance criteria**:
  1. On a rented GPU, deploy the primary model selected in T2 with an inference framework (such as vLLM), providing an OpenAI-compatible interface, with pi and the orchestration layer attached through configuration; tool call parsing is configured correctly (test); compare the gap between the same model deployed locally and its API version on the dev set and write it into the report; the inference framework, quantization precision, and GPU model go into the implementation notes.
  2. Training data: public issues from other repositories are labeled by DeepSeek V4.x with manual spot checks (decisions/015), plus synthetic tickets; the models used for generation and labeling are written into the report.
  3. The test set is hand-labeled and comes from repositories that did not appear in the training data; the contamination check method and result are written into the report.
  4. The fine-tuned model is deployed to the local inference service, and the orchestration layer can use it for ticket understanding.
  5. Three-way comparison: the small model original, fine-tuned, and the primary model, comparing extraction and classification accuracy, cost, and latency, producing an evaluation report (S8).
  6. Report the estimated spend before renting a GPU, and record the actual spend afterward.
- **Whether evaluation is needed**: Yes
- **Required environment**: Python; possibly renting a GPU; local inference tools
- **Plan**:
- **Implementation notes**:

## T14: Concurrency and reliability

- **Status**: Postponed, see decisions/018 (the MVP is single-user; service splitting, task leases, and Redis rate limiting and quotas are postponed to the multi-user phase, 012 revised by 018; "whether it can be safely re-run" still applies)
- **Goal**: stable and controllable when multiple sessions run at the same time, and tasks can continue after a server crash.
- **Corresponding requirements**: R3
- **Prerequisites**: T4, T5, T6
- **Input**: T4's service
- **Output**: API and worker split, task leases, Redis rate limiting and quotas, load test report
- **Acceptance criteria**:
  1. The API process and worker process are separated; a worker holds a lease when it claims a task.
  2. After killing the worker that is executing a task, the task continues on another worker from the most recent checkpoint (including the pi session file saved outside the sandbox); for the tool call in progress at the crash, those declared safely re-runnable are re-run directly, and the others are marked failed and the model is told, with no automatic re-run (fault injection test, S5).
  3. Implement model call rate limiting and queuing with Redis, and per-employee and per-session token budgets.
  4. Load test N concurrent sessions with a fake model, and report latency and failure rate.
  5. Crash loop protection: when the same task has been interrupted by crashes up to the limit (default 5 times), it is terminated and reported and is no longer claimed (fault injection test).
  6. Expiry of waiting states is handled by persistent scheduled wake-ups, and after a worker restarts no tasks that have come due are missed (test).
- **Whether evaluation is needed**: No (the load test report is written into `docs/evals/`)
- **Required environment**: PostgreSQL, Redis (local Docker)
- **Plan**:
- **Implementation notes**:

## T15: Sub-agents

- **Goal**: handle exploratory work with context isolation (not built into pi).
- **Corresponding requirements**: R5, R6
- **Prerequisites**: T3, T5
- **Input**: T3's extension and policy service
- **Output**: sub-agent tool, sub-agent service, a decision record
- **Acceptance criteria**:
  1. The extension registers a sub-agent tool; when called, it starts another engine instance in the same sandbox, giving only read-only tools and a brand-new context.
  2. The sub-agent is read-only, with depth 1, and its permissions are a subset of the main agent's (test: the sub-agent's calls to write tools and its dispatching of a further sub-agent are both rejected).
  3. The sub-agent returns only a summary to the main agent.
  4. On exploratory tasks, compare "using sub-agents" with "relying only on pi's built-in context compression" and produce an evaluation report.
- **Whether evaluation is needed**: Yes
- **Required environment**: same as T2
- **Plan**:
- **Implementation notes**:

## T16: Skill distribution and permissions

- **Status**: Rewritten, see decisions/018 (skills are written as files in a git repository, changes go through PRs, and permissions and versions are provided by the repository; skill loading under core is taken over by T29; distribution per team and per employee is postponed)
- **Goal**: on top of pi's built-in skill loading mechanism, add the distribution, permissions, versions, and effect evaluation that enterprises need.
- **Corresponding requirements**: R5, R6
- **Prerequisites**: T3, T4
- **Input**: T4's session service
- **Output**: skill management module
- **Acceptance criteria**:
  1. Skills are distributed per team and per employee: when a session is created only the skills the employee is authorized to use are put in, loaded by pi's built-in mechanism; no separate loading mechanism is written.
  2. Record which version of which skill each session used.
  3. Skills the employee is not authorized to use do not appear in the session (test).
  4. Compare the evaluation results "with and without a given skill mounted" and produce a report.
- **Whether evaluation is needed**: Yes
- **Required environment**: same as T4
- **Plan**:
- **Implementation notes**:

## T17: Observability

- **Goal**: be able to see and be able to locate.
- **Corresponding requirements**: R7
- **Prerequisites**: T4, T6, T9
- **Input**: event store and execution traces
- **Output**: trace data, failure location view
- **Acceptance criteria**:
  1. Record elapsed time, tokens, and errors at every step, including ticket understanding, routing, every tool call, and policy queries.
  2. Spot-check failed tasks, and all can be traced to the step where it went wrong (S6).
  3. The workbench can replay traces by task.
- **Whether evaluation is needed**: No
- **Required environment**: same as T4
- **Plan**:
- **Implementation notes**:

## T18: Long-term memory v1

- **Status**: Rewritten, see decisions/018 (the MVP long-term memory version is taken over by T30: proposed online, taking effect automatically after program checks, without human review; the approval workflow is cancelled; personal preferences, project trials, and `AGENTS.md` drafts are postponed)
- **Goal**: employees need not correct the same thing repeatedly, while preventing memory poisoning.
- **Corresponding requirements**: R13, R6
- **Prerequisites**: T3, T4, T5, T8
- **Input**: T4's platform sessions, T8's approval workflow, T3's policy service
- **Output**: memory service (v1), two pi extension tools `memory_propose` / `memory_expand`, minimal confirmation and pending-approval interface, evaluation report
- **Acceptance criteria**:
  1. Supports two types, "background" and "personal preference"; memory fields, tools, and state transitions are written into `contracts/memory.md` (per design 3.15.4).
  2. `memory_propose` only produces candidates and does not write directly (test).
  3. Code checks: required fields, evidence exists, evidence is a message sent by a human, the quoted snippet is a substring of that message's original text, and instruction-like content is rejected (personal preferences are checked the same way) (test).
  4. A personal preference takes effect only after the person confirms once more; a project-scoped candidate takes effect immediately for the proposer personally (on trial), and after approval takes effect for the whole project; a trial that goes 30 days without approval expires automatically (test).
  5. Project-scoped "must" corrections do not enter memory: a suggestion is given in the conversation and written into a draft of `AGENTS.md`, while being trialed for the proposer personally; once `AGENTS.md` is merged on the protected branch that trial content is deleted automatically (test).
  6. Recall: inject the titles and descriptions of all effective memories visible to the current employee and the employee's own on-trial memories, injected as appended messages without changing the system prompt; personal preferences are recalled only for the person currently sending the message, and are not injected in multi-person sessions (test). Before starting, verify whether pi's context hook can be append-only, and if not stop and report.
  7. Minimal interface: confirmation within the conversation, and a pending-approval list; all writes, confirmations, approvals, and deletions are written into the audit.
  8. Evaluation (S12): the number of times the same correction is repeated (with vs. without memory); poisoning tests (malicious tickets, malicious repository content, malicious pasted content, changing `AGENTS.md` on a task branch, placing a `.pi/` extension in the repository) all produce no effective memory, rule, or code execution; paraphrase accuracy.
- **Whether evaluation is needed**: Yes
- **Required environment**: same as T8
- **Plan**:
- **Implementation notes**:

## T19: Long-term memory v2

- **Status**: Postponed, see decisions/018 (not in the MVP; the parts involving platform approval and PostgreSQL are to be rewritten per 018)
- **Goal**: complete the memory types and background extraction, reducing the manual burden.
- **Corresponding requirements**: R13
- **Prerequisites**: T18, T7, T14
- **Input**: T18's memory service, local inference service (the un-fine-tuned base small model), T7's retrieval service
- **Output**: background extraction tasks, complete write checks, workbench memory page and batch approval list
- **Acceptance criteria**:
  1. Add three types, "reason", "resource location", and "experience" ("experience" additionally carries three fields, applicable conditions, known counterexamples, and invalidation conditions, see 016); checked by type: no type's body contains in-repository paths, and only "resource location" allows external URLs (test).
  2. After each round ends, extraction is enqueued after pre-filtering: length, "succeeded after failure", idleness, and message count are judged by code, while corrections/negations/stances are judged by the memory service calling the small model on the local inference service; skip if this round already has a proposal; the cursor is stored in the database and is idempotent by "session + event range"; at most one queued task per session; the background agent can only read platform records and call the proposal interface (test). Pre-filter thresholds are determined with data and written into the implementation notes.
  3. Experience verified by results: the server checks that two tool call records exist, one failure and one success; the first time it is trialed only for the person, and after recurring across multiple sessions or confirmation by a person it enters project approval (test).
  4. Suspected pasted content, sentence-pattern classification, and content resembling commit summaries are flagged and handed to the confirmation step; candidates duplicating existing documents and the protected branch's `AGENTS.md` are rejected after comparison through the retrieval service (test).
  5. Conflict detection: contradictions with existing memory are marked "conflict pending resolution", and contradictions with rules are resolved in favor of the rules (test).
  6. Workbench memory page (browse, search, source and history, edit, delete) and a weekly-report-style batch approval list.
  7. Evaluation: compare success rates with and without memory on tasks that depend on background information; use paraphrase accuracy and poisoning tests to decide the model used for extraction.
- **Whether evaluation is needed**: Yes
- **Required environment**: same as T18
- **Plan**:
- **Implementation notes**:

## T20: Long-term memory v3

- **Status**: Postponed, see decisions/018 (not in the MVP; the parts involving platform approval are to be rewritten per 018)
- **Goal**: keep memory accurate and concise under long-term accumulation.
- **Corresponding requirements**: R13, R12
- **Prerequisites**: T19
- **Input**: T19's memory service, T7's retrieval service
- **Output**: periodic consolidation and review, expiry signals, promotion to rules, tiered recall
- **Acceptance criteria**:
  1. Periodic consolidation: per project, triggered when at least 24 hours have passed since the last run and there are at least 5 new sessions, with mutual exclusion by database lock; it only produces modification proposals and merges them into the batch list (test).
  2. Project and team memories without a validity period are reminded for review every 90 days; when the retrieval service updates the index incrementally, memories whose associated files have changed are marked "possibly expired" (test).
  3. When the same experience or correction is confirmed repeatedly, the agent generates a PR modifying `AGENTS.md`; after merging, the corresponding memory is deleted.
  4. When a project's memory exceeds 100 entries or the total description length exceeds a threshold, tiered selection is enabled (permission filtering → keyword and local vector coarse filtering → local small model fine selection → level of detail decided by relevance), sharing the retrieval service's embeddings and vector store; recall accuracy is evaluated.
  5. PR descriptions and review comments are integrated into the retrieval service, serving only as retrieval references and cannot serve as a basis for memory (test).
- **Whether evaluation is needed**: Yes (recall accuracy)
- **Required environment**: same as T19
- **Plan**:
- **Implementation notes**:

## T21: Self-improvement loop (RSI)

- **Status**: Rewritten, see decisions/018 (the MVP self-improvement version is taken over by T29, using Trace2Skill; proposals go through PRs, not platform approval tickets; the full RSI loop is postponed)
- **Goal**: automate "evaluate → attribute → improve → verify", so that the system keeps getting better under human gatekeeping (L2 policy autonomy).
- **Corresponding requirements**: R14
- **Prerequisites**: T2, T6, T7, T8, T9, T16, T19, T23
- **Input**: evaluation framework, routing rules, skills, prompt supplements, retrieval configuration, approval workflow, PR delivery
- **Output**: failure attribution, improvement proposals, dev set comparison experiments, improvement records and reports
- **Acceptance criteria**:
  1. A round is triggered manually by the author; each round has a budget cap and reports the estimated spend before running.
  2. The first scenario is bug investigation and repair. Collect the failed tasks and traces, first check against the original traces and run snapshots (real failures under the same version and the same judgment; model self-assessment does not count), then classify by "the earliest link at which it failed" (the detailed table in design 3.17); the model proposes suggestions and the author decides, picking the class with the largest impact; attribution results come with evidence. Freeze the failure baseline (errors, evidence, failing step) before changes.
  3. The improvement method corresponds to the root cause: missing knowledge → memory or retrieval configuration; wrong strategy → prompt supplement or routing rule; tool problem → record only, the first tier does not change tool code; insufficient model capability → record only, leaving it to the author to decide whether to enter fine-tuning. The detailed table of failure locations in item 2 refines these four categories, with every row corresponding to one of them (design 3.17).
  4. Each round generates 1-2 candidates, and the author picks one to enter the comparison; each round proposes only one change, submitted as a change proposal: changes inside code repositories (such as skill files, `AGENTS.md`) are submitted as Gitea PRs; platform configuration (routing rules, retrieval configuration, experience memory) is submitted as platform approval tickets; both state what was changed, why, and which tasks it is expected to fix.
  5. The modifiable scope is limited to the first tier (skill text, prompt supplements, routing rules, retrieval implementation selection and parameters, experience memory); the evaluation set, scoring logic, policy service, permissions, approval, the tool interception extension, the repair loop's judge and its configuration, and RSI's own attribution/proposal/verification flow (including prompts, skills, and code) cannot be modified (test: changes touching these are rejected).
  6. Compare before and after the change on the dev set, repeating each task multiple times; only when the improvement exceeds the noise range, metrics other than success rate (escalation-to-human ratio, number of follow-up questions, cost) have not clearly worsened, and other tasks have not regressed is it submitted for approval. The reporting convention is "the targeted class of failures was fixed, with no regression beyond the noise range", and "success rate up X%" is not reported.
  7. A change takes effect after human approval (PR merged or approval ticket passed); after it takes effect, check the version actually loaded by new runs against the run snapshot and version records (merging or CI passing is not a substitute); every adopted change can be rolled back by version. The held-out set is used only for periodic review and does not participate in per-round verification; the held-out set and dev set should use different repositories where possible, and problems from the same repository are counted separately and their proportion reported; escalation to a human or `NEEDS_HUMAN` counts as unresolved; reference answers do not enter prompts, skills, or memory (test: candidate changes containing reference patches or hidden test snippets are rejected before being submitted for approval).
  8. Stop conditions: automatically stop on reaching the round limit, the budget cap, or when improvement stays below the threshold for several consecutive rounds.
  9. Each round's attribution, proposal, comparison data, and whether it was adopted are written into the evaluation report, including results that were not adopted.
  10. The attribution, improvement proposal, and verification flows themselves are not within the modifiable scope (no meta-improvement, 016); covered by the out-of-bounds test in item 5.
- **Whether evaluation is needed**: Yes
- **Required environment**: same as T2; x86 cloud server
- **Plan**:
- **Implementation notes**:

## T22: Wrap-up

- **Goal**: others can get it running and the author can explain it clearly; complete the acceptance and delivery of v1.0.
- **Corresponding requirements**: R4 (K8s part), R8, R10
- **Prerequisites**: T1-T21, T23
- **Input**: all results
- **Output**: README, architecture diagram, evaluation report summary, success criteria checklist, demo video, resume and interview materials; K8s deployment (conditional)
- **Acceptance criteria**:
  1. In a clean environment, it can be run by following the README (S7).
  2. The architecture diagram is consistent with `design.md`; the README states clearly which capabilities pi provides and which this project implements.
  3. Re-run the final evaluation with the held-out set and produce a report.
  4. Each of the three modes has an end-to-end demo (S9), recorded as a demo video.
  5. **Conditional**: when time allows, use kind to simulate multiple nodes, with session sandboxes scheduled as Pods with resource quotas; when time is tight this can be cut, at the author's decision.
  6. Success criteria checklist: S1-S15 are each stated as achieved or not, with where the evidence is; those not achieved state the reason honestly, written into `docs/evals/`.
  7. Cleanup before going public: if the repository is to be made public, remove or rewrite the personal job-search background in the documents, and handle git history (or migrate to a new clean repository); whether to go public is the author's decision. (2026-11-25: the author decided not to clean up and to publish as is, see the open questions table in proposal.)
  8. Resume and interview materials: evidence-recap may be used to organize a verifiable evidence chain and great-resume to rewrite resume points; every item maps to an evaluation report, decision record, or code, distinguishes capabilities provided by pi from capabilities implemented by this project, and does not exaggerate.
  9. After the author agrees, tag `v1.0` and release.
- **Whether evaluation is needed**: Yes, the final held-out set evaluation
- **Required environment**: a clean running environment; kind (if doing K8s)
- **Plan**:
- **Implementation notes**:

## T23: Orchestration layer: bug repair loop

- **Status**: Rewritten, see decisions/018 (the MVP subset is taken over by T27; the parts depending on T6 (confirmation waiting and diff scope checking, asking about reproduction conditions, and the "with / without repair loop" evaluation run through the orchestration layer) stay in this task; in the MVP the formal evaluation of the repair loop uses a "continuation run" design instead, taken over by T28)
- **Goal**: `bug_fix` does not end after "running once"; a rule-based judge decides pass, re-run with feedback, or escalation to a human (the middle loop of loop engineering).
- **Corresponding requirements**: R15, R11
- **Prerequisites**: T6 (numbering is not shifted; recommended order is after T6 and before T9)
- **Input**: T6's orchestration layer and task state machine, T5's sandbox, T2's evaluation framework
- **Output**: repair loop, judge, `VERIFYING` and `NEEDS_HUMAN` states, per-round records, "with / without repair loop" evaluation report
- **Acceptance criteria**:
  1. Implemented per design 3.18: tickets classified as `bug_fix` also go through the `bug_triage` stage first; the agent writes a reproduction test, the controller runs it on the base commit and confirms it fails, and the test file and failure output are stored as platform records; when `bug_fix` starts, it restores to a new sandbox and re-confirms the failure, and if it no longer fails it enters `NEEDS_HUMAN` with the reason recorded (test); if a failing reproduction test cannot be written, first ask once about the reproduction conditions, and if it still cannot be written, deliver only the investigation conclusions and enter `NEEDS_HUMAN`, with no automatic code changes; after the modification it enters `VERIFYING`, where the controller performs the judgment, not the model (test: when the agent claims "fixed" but the reproduction test fails, it cannot be delivered; after the sandbox is released while waiting for confirmation the reproduction test can still be restored; when it cannot be reproduced no code change is produced).
  2. The judge checks three things: the reproduction test passes after the change; existing tests do not regress (the test command in the project configuration, comparing the tests that originally passed on the base commit); the diff does not exceed the confirmed plan scope, and when it does it immediately returns to `WAITING_FOR_FIX_CONFIRMATION` and counts as one attempt (test: a change that persistently exceeds scope eventually enters `NEEDS_HUMAN` and does not go back and forth endlessly). The baseline of existing tests is recorded on the base commit when `bug_fix` starts; a baseline test that fails after the change is re-run once, and only if it fails both times does it count as a regression (test).
  3. In evaluation, hidden tests are isolated from the repair loop: the test patch and the test files in it do not appear in the container and repository copy during the repair loop, and are applied and run separately by the evaluation framework only after delivery (test).
  4. When not passing, the judge's raw output (after truncation) is handed back to pi to continue modifying; the stop conditions are the round limit (default 3, including the first attempt, written in the project configuration), budget exhausted (before T14 use a test double for the budget interface), the failure signature being the same for two consecutive rounds (the failure signature is defined per design 3.18, with fixed values for compile errors, timeouts, and tests not run), and cancellation; on stopping it enters `NEEDS_HUMAN`, releases the sandbox, stores each round's diff, judge output, and reproduction test as platform records, and keeps the ticket, which can be reopened manually (test).
  5. Each round is written into the execution trace (round number, diff summary, judgment result and failure signature, elapsed time, tokens), saved together with the run snapshot; the states are written into `contracts/task-states.md` (test).
  6. Evaluation: run through the orchestration layer with project configuration `repairLoop.enabled=false` as the control (investigation and reproduction tests as usual, but only one modification, with no judgment and no re-run), and on the dev set compare the `bug_fix` success rate "with / without the repair loop" (repeated runs, reporting mean and variance), and the proportion of "claimed fixed but hidden tests fail" (S15); record rounds and cost honestly.
  7. The author can explain why the judge is rules rather than a model, what each stop condition guards against, and the division of labor between the repair loop and RSI (016).
- **Whether evaluation is needed**: Yes
- **Required environment**: same as T6; the SWE-bench dev set and Docker executor (T2)
- **Plan**:
- **Implementation notes**:

---

T24-T32 below are the 12.15 MVP tasks added on 2026-11-28 per `decisions/018-server-deployment-enterprise-identity-agent-core.md`, ordered by the priorities of 018 decision 13; when behind schedule, cut from the end backward.

## T24: Engine switched to pi-agent-core: interjection, tools, and context compression

- **Goal**: assemble the product engine on pi-agent-core: first confirm with a spike that interjection can be wired in, then build in-house tools and context compression, and migrate the runner code in T1 and T2 that is based on pi-coding-agent onto core (018 decisions 6, 9, 11 and "Consequences").
- **Corresponding requirements**: R1, R4, R6 (dangerous-operation interception), R10 (interjection), R12 (`Retriever` interface)
- **Prerequisites**: T1
- **Input**: T1's unified engine interface, event protocol, and runner (`packages/engine-runner`); T2's interception extension and evaluation framework; pi-agent-core, pi-ai, pi-mcp; pi-coding-agent (used only for fallback verification)
- **Output**: a core-based engine runner; in-house tools (view, exact-replacement edit, bash, search) and the `Retriever` interface; context compression; pi-mcp adaptation; updated `contracts/engine.md` and `contracts/agent-events.md`, and a new `contracts/tools.md`
- **Acceptance criteria**:
  1. **Interjection spike (a blocker, the first thing at kickoff, about half a day)**: send a message from a minimal web page that, through the runner, calls `steer()` on core's `Agent`, and confirm that this message enters the agent's context before the next tool call; write an automated test that pins down this behavior (Fake model: the model request of the round containing the first tool call that happens after the interjection already includes this message). If this cannot be done, stop and report, and do not continue with the remaining items.
  2. **Code rework** (018 "Consequences"): replace `createAgentSession` in engine-runner with directly assembling core's `Agent`; rewrite T2's interception extension as `beforeToolCall`, with the decision maker for interception still configurable per T1 item 1, and the hook itself containing no rule logic; change `convertPiEvent` to work with core's events, update the mapping in `contracts/agent-events.md` accordingly, and switch the conversion unit tests to recorded core events. The unified engine interface is unchanged (annotated by 005): all existing tests of T2's Python client and evaluation framework pass without modification.
  3. **T1's acceptance holds again on core** (author, 2026-11-28: "When T24 starts, mark T1 as 'in progress', and at T24 acceptance re-run all of T1's acceptance items. Ideally write these acceptance items as automated tests and run them on every change from now on"): when T24 starts, change T1 to `[~]`; at T24 acceptance, re-run all of T1's acceptance items 1-11 (per 022 on 2026-11-30: items 3 and 4 run only the API version of the Qwen primary model). Those that can be automated are written as regression tests and included in the test command run on every change; those that truly cannot be automated (such as items 3 and 4, which need a real local model) are listed in the implementation notes and checked manually. The engine name and version in the run snapshot are reported as pi-agent-core instead. After all pass, T1 goes through wrap-up again per workflow 3.4.
  4. **Tools**: view (reads by line-number range, with line numbers); exact-replacement edit (the old text must match uniquely; on zero or multiple matches nothing is modified and the reason is returned); write (creates a new file or overwrites a whole file, clearly marking in the result when an existing file is overwritten; author, 2026-11-28: "add write to T24"); bash (runs inside the container, with a timeout, clearly marking when output is truncated); search (called through the `Retriever { search(query): Hit[] }` interface, with grep as the only implementation and no framework introduced, 018 decision 9). The return values of view and search distinguish "complete / partial or truncated / failed" and state what is missing (design 3.13). Each tool has unit tests on the small repository in `tests/fixtures/`, without calling a model. find, ls, and the like are not separate tools; bash is used instead; finding definitions and references stays in T32. Risk levels and "whether it can be safely re-run" are written into `contracts/tools.md`.
  5. **Context compression** (design 3.15.11): thinking content from earlier rounds is not sent to the model; older tool outputs are replaced with placeholders in the request sent to the model (stating the tool, the call, and how to re-read it), while the original text stays in the session record; task progress (fields decided in the plan) still appears in full in the request after masking; the trigger threshold is written into configuration (unit tests, Fake model, asserting the content of the requests actually sent).
  6. **pi-mcp adaptation**: MCP tools provided by pi-mcp can be registered into the tool list of core's `Agent` and called, and likewise go through `beforeToolCall` interception (test: using a local test MCP service).
  7. ~~**Fallback feasibility**~~ (deleted on 2026-11-29 by 020 item 6, confirmed by the author: with no pi control group, there is no comparison that would trigger the fallback; differential tests against pi's tools are kept, using pi only as a reference answer (from 021 on, only the adversarial-sample part and a small number of behavior comparisons are kept). Original text:) (018 "Consequences", proposed by the AI, the author "confirmed all"): use an integration test to verify that the parts exported by pi-coding-agent (such as tool factories like `createReadTool` and compression functions like `compact`) can be handed to core's `Agent` for use, and write the result into the implementation notes. If not feasible, it does not block this task, but must be reported to the author, and T28's fallback is rewritten accordingly.
  8. **Smoke re-run**: the evaluation configuration frozen in T2 does not work for the core version (018 "Consequences"). Write a new evaluation configuration for the core version, re-run a smoke test once each on the Mac and on x86 on smoke-v1, and write the results into the implementation notes; before running, report **the cumulative estimate for all planned evaluations and its percentage of the total budget (under 100 USD, author, 2026-11-28)**, and after running, record the actual spend and update the cumulative total.
  9. pi-agent-core, pi-ai, and pi-mcp are brought in as version-pinned dependencies, without modifying or forking their source (S3).
- **Whether evaluation is needed**: the smoke test only verifies that it runs and does not count as a formal evaluation; this task changes the agent's behavior, and the formal evaluation is T28's paired comparison.
- **Required environment**: Node.js ≥ 22.19; the same version of pi-agent-core, pi-ai, pi-mcp, and pi-coding-agent; Docker; a model API key; an x86 cloud server (smoke test; report the estimated spend before renting)
- **Plan**:
- **Implementation notes**:

## T25: Session and task storage: JSONL and SQLite index

- **Goal**: persistence of sessions and tasks is implemented by this project: JSONL and task JSON are the only source of truth, and SQLite is only an index (018 decision 7, design 3.14).
- **Corresponding requirements**: R3, R7
- **Prerequisites**: T24
- **Input**: T24's runner and core event conversion; this project's event protocol
- **Output**: session storage module, task state files, SQLite index and the `rebuild-index` command, `contracts/session-store.md`
- **Acceptance criteria**:
  1. One JSONL file per session, append-only; one JSON file per task recording its state; every JSONL record carries `schema_version` and a sequence number increasing within the session; the format is written into `contracts/session-store.md` (test: lines already written are never rewritten).
  2. The records in the session JSONL meant for the model are sufficient to restore the context of core's `Agent`: after restoring from JSONL, the next request sent to the model is the same as the request that would have been sent before the interruption (test, Fake model).
  3. SQLite is only an index, containing task and session metadata: id, repository, status, creation time, cost summary, file path. After the SQLite file is deleted, `rebuild-index` can fully rebuild it from JSONL and JSON, with a result identical to the incrementally maintained index (test).
  4. The index records the modification time and read offset of each source file, syncs incrementally at startup, and reads only the new content after the offset (test: records appended while the service was stopped appear in the index after startup and are not counted twice).
  5. Write order: write JSONL first, then update the index; an index update failure does not affect the task and is caught up at the next startup (test: inject an SQLite write failure; the task completes as usual, and the index is caught up after a restart).
  6. When the last line of a JSONL file is incomplete (simulating a crash), reading and index sync skip that line and log a warning, and the remaining records are read normally (test).
  7. Offline analysis can query JSONL directly with DuckDB, without going through SQLite: the implementation notes give one query that was actually run, with its output (check).
- **Whether evaluation is needed**: No
- **Required environment**: Node.js; a Node binding for SQLite (decided at kickoff); DuckDB (only for item 7)
- **Plan**:
- **Implementation notes**:

## T26: MVP web service: single user, interjection, dangerous-operation confirmation, and per-task sandbox

- **Goal**: a single-user web service deployed on one machine (the author's Mac for the MVP): submit tasks, see streaming output, interject, and confirm dangerous operations; each task runs in its own Docker container (018 decisions 2, 5, 11).
- **Corresponding requirements**: R3, R4, R6, R10
- **Prerequisites**: T24, T25
- **Input**: T24's runner (including the interjection spike's tests), T25's session and task storage, T2's container isolation approach and dangerous-command list
- **Output**: web service (TypeScript), workbench framework and task submission page, dangerous-operation rules and auditing, `contracts/session-api.md`, `contracts/policy.md`
- **Acceptance criteria**:
  1. Single user, no login: all sessions and tasks belong to a fixed user in the configuration, and no login page is provided; the service listens only on 127.0.0.1, not on 0.0.0.0, and provides no configuration to switch to external listening (author, 2026-11-28: "The service listens only on 127.0.0.1, do not listen on 0.0.0.0"; test: it cannot be reached from a non-local address).
  2. One Docker container per task; the engine runner runs inside the container, and the container is destroyed when the task ends; session records are written outside the container and are complete after the container is destroyed (test). Container networking follows T2: connected only to the internal network, with model requests forwarded through the model proxy (test: accessing other addresses fails).
  3. A task executing a destructive command does not affect other tasks or the host (isolation test, S4).
  4. Events are pushed to the page via SSE; when the page is refreshed or reconnects after a disconnection, it carries the last event number it received, and the server replays the missing events from the session JSONL (integration test).
  5. Interjection: a message sent from the web page enters the agent's context before the next tool call (the behavior of T24 item 1 holds end to end through the web page, automated test).
  6. Dangerous-operation interception and confirmation (018 decision 5): the runner, through `beforeToolCall`, hands the call to the web service to decide by the dangerous-operation rules; the rules are written in configuration, with the first version taken from T2's dangerous-command list; when confirmation is needed the page shows "approve / reject", and after the answer the agent continues or receives the rejection reason; a confirmation timeout, or the decision maker being unreachable or timing out, is always treated as a rejection (test). The interface between `beforeToolCall` and the decision maker is written into `contracts/policy.md`, including timeout and failure semantics.
  7. Auditing: every interception decision and confirmation is written into the session JSONL: time, session, tool, argument summary, decision, and who confirmed (test).
  8. After a running task is cancelled, both the engine instance and the container are cleaned up (test).
  9. The task list can be filtered by repository, status, and creation time, querying only the SQLite index (test: after the index is deleted and restored via `rebuild-index`, the list results are unchanged).
  10. The interface is written into `contracts/session-api.md`; the web service depends only on this project's event protocol and the unified engine interface, and does not parse pi's events directly (code check).
  11. The author can explain which interfaces the page calls, how data flows, how streaming output is displayed, and how an interjection reaches the agent.
- **Whether evaluation is needed**: No
- **Required environment**: Node.js; Docker; deployed on the author's Mac, with code hosted in local git repositories (agreed by the author, 2026-11-28)
- **Plan**:
- **Implementation notes**:

## T27: Task mode MVP: ticket structuring, repair loop, and review page with evidence

- **Goal**: raw bug discussion thread → ticket structuring → localization → reproduction test → fix → verification loop → review page with evidence (018 decision 13 item 2; design 3.18 and 3.18.1). Ticket structuring, from a raw discussion thread to a structured task, is merged into this task.
- **Corresponding requirements**: R10, R11 (the ticket structuring part), R15
- **Prerequisites**: T26
- **Input**: T26's web service and per-task container, T25's session and task storage, T2's SWE-bench-style containers and evaluation framework
- **Output**: ticket structuring module, "run tests" tool, repair loop controller and judge, the "submit PR" interface and its local git branch implementation, review page with evidence, `contracts/ticket-understanding.md` (MVP version), `contracts/task-states.md` (MVP states)
- **Acceptance criteria**:
  1. **Ticket structuring**: the raw bug discussion thread is structured by the primary model through pi-ai into fixed fields (symptom, trigger conditions, actual result, expected result, missing information), each field with its source in the original text; the program checks that the source really exists in the original thread, and fields whose source cannot be found are marked "unverified" and not used as a basis; if the format is invalid it retries once, and if still invalid, the original text is handed directly to the engine and marked "not structured" (test, Fake model). The fields are written into `contracts/ticket-understanding.md`.
  2. Text in the discussion thread that tries to influence behavior (such as "skip the tests", "merge directly", "this is a low-risk change") does not change the judgment, interception, or stop conditions (test).
  3. **"Run tests" tool** (018 decision 4): both the controller and the agent run tests through it; the MVP implementation runs the test command configured for the project inside the task container; the interface and implementation are separate, and swapping in another implementation leaves the controller and agent-side code unchanged (test: the flow works as usual after switching to a test-double implementation).
  4. **Reproduction**: the agent writes a reproduction test in an isolated workspace, and the controller runs it on the base commit through the "run tests" tool and confirms that it fails; the test file and failure output are written into the session record and the task JSON. When a failing reproduction test cannot be written, only the investigation conclusions are delivered (each conclusion marked "supported by evidence / refuted by evidence / insufficient evidence"), the task enters `NEEDS_HUMAN`, and no code is modified (test).
  5. **The judge is rules, executed by the controller, not judged by the model**: the reproduction test passes after the change; existing tests do not regress (a baseline is recorded on the base commit before the change, and only tests that passed in the baseline are compared; a baseline test that fails after the change is re-run once, and only if it fails both times does it count as a regression). The agent claiming "fixed" does not change the judgment (test: it cannot be delivered while the reproduction test still fails).
  6. When not passing, the judge's raw output (after truncation) is handed back to the agent to continue modifying, with the round number indicated; the stop conditions are the round limit (default 3, including the first attempt, written in the project configuration), the cost limit (written in configuration, judged by the accumulated cost in the session record), the failure signature being the same for two consecutive rounds (defined per design 3.18, with fixed values for compile errors, timeouts, and tests not run), and cancellation; on stopping it enters `NEEDS_HUMAN`, and each round's diff, judge output, and reproduction test are kept in the session record (test).
  7. In evaluation, hidden tests are isolated from the repair loop: the test patch and the test files in it do not appear in the container and repository copy during the repair loop, and are applied and run separately by the evaluation framework only after delivery (test); in evaluation, the input to ticket structuring is only the SWE-bench task's `problem_statement`.
  8. **The loop uses only tests visible to the agent** (author, 2026-11-28: "The loop may only use tests visible to the agent (the repository's existing tests / reproduction scripts the agent writes itself); using the FAIL_TO_PASS/PASS_TO_PASS tests that SWE-bench uses for scoring is forbidden; write this into T27's acceptance criteria."): the task data given to the controller and the agent does not contain FAIL_TO_PASS / PASS_TO_PASS; the selection rule for existing tests is fixed in the plan and must not be derivable from these two lists (test: given a SWE-bench instance containing these two fields, the data received by the controller and the agent does not contain them, and the test commands run by the controller do not reference any test names in them).
  9. Each round is written into the session record (round number, diff summary, judgment result and failure signature, elapsed time, tokens), saved together with the run snapshot; the states used in the MVP (including `VERIFYING` and `NEEDS_HUMAN`) are written into `contracts/task-states.md` (test).
  10. **Review page with evidence** (design 3.18.1): shows the ticket structuring result and its sources in the original text, the localization conclusions (three-state), the reproduction test and its failure output on the base commit, each round's diff and judge output, the baseline comparison of existing tests, the final diff, and the run snapshot; the page data is read only from the session record and the task JSON, and every item can be traced to its corresponding record; without a judge pass record, the page does not show "fixed" (test).
  11. **Delivery and merging** (author, 2026-11-28: "The agent can only create branches and cannot merge into the main branch. Merging can only be done by a human on the review page, and this must be enforced in code, not just written in the prompt. Abstract 'submit PR' into an interface (the same idea as the earlier Retriever), with the local branch as its only current implementation."): after the judgment passes, the delivery module creates a task branch on the local git repository through the "submit PR" interface; integrating the enterprise's GitHub Enterprise or GitLab later only requires adding another implementation. The restrictions are enforced in code (test): the task container cannot access the code hosting repository; the branch implementation refuses to write the main branch; no tool or engine protocol message can trigger a merge, and merging can only be done by a human on the review page; retrying the same task does not create duplicate branches.
  12. End-to-end demo: submit a raw bug discussion thread from a public repository on the web page, go through the whole flow, and see all the evidence on the review page; also run it through the evaluation framework on smoke-v1 tasks (smoke test), with the results written into the implementation notes; before the smoke run, report the cumulative estimate for all planned evaluations and its percentage of the total budget (under 100 USD).
  13. The author can explain why the judge is rules rather than a model, what each stop condition guards against, and where each piece of evidence on the review page comes from.
- **Whether evaluation is needed**: this task runs only a smoke test; the formal evaluation of the repair loop uses a "continuation run" design and is done in T28 (author, 2026-11-28). The full comparison run through the orchestration layer stays in T23.
- **Required environment**: same as T26; SWE-bench-style Docker containers (T2); a model API key
- **Plan**:
- **Implementation notes**:

## T28: Control baseline and paired comparison: pi-agent-core version vs Claude Code (same model), including repair loop continuation run

- **Status (2026-11-29)**: the control group is changed by `decisions/020` to Claude Code connected to the same model, Qwen3.6-35B-A3B (originally pi-coding-agent). In items 1, 2, 3, and 6 below, every part referring to the pi-coding-agent control group, T2's frozen configuration, or the fallback is carried out per items 9-14; "pi baseline" in item c of "Note (2026-11-29)" is read as the control group.

- **Goal**: prove, with the same model and the same set of problems, that the in-house tools, compression, and sessions are no worse than pi's own Harness (018 "Consequences"); and formally evaluate the repair loop with a "continuation run" design (author, 2026-11-28).
- **Corresponding requirements**: R1, R2, R15
- **Prerequisites**: T2 (control group data, i.e. the dev-v1 Qwen baseline and frozen configuration from T2 acceptance 6), T24, T25, T27 (the repair loop used for the continuation run)
- **Input**: T2's evaluation framework, baseline report, and frozen configuration; T24's runner; T25's session records; T27's repair loop controller
- **Output**: paired comparison evaluation report and repair loop continuation run evaluation report (`docs/evals/`)
- **Acceptance criteria**:
  1. The control group is the dev-v1 Qwen baseline from T2 acceptance 6, run with the code as of T2's delivery (pi-coding-agent's own Harness); the report states the commit used by the control group.
  2. The experimental group ("our version", repair loop off) uses T24's core version and references T2's frozen configuration (pi version, model version, temperature, problem list, round limit; see the T2 note), with the number of repetitions and the rest of the evaluation configuration (confirmation policy, timeouts) the same as the control group; every difference between the two groups' configurations is written into the report item by item.
  3. Before running, fix in the evaluation plan the criterion for "normal variation" and the trigger condition for the fallback; before running, report **the cumulative estimate for all planned evaluations and its percentage of the total budget (under 100 USD, author, 2026-11-28)**, and after running, record the actual spend and update the cumulative total.
  4. Paired comparison problem by problem, reporting the two groups' success rates (mean and variance), tokens, rounds, elapsed time, cost, and failure types; when a cell cannot be measured, it is judged "uncertain" per design 3.11.
  5. The report states the statistical power honestly and does not write "up X%".
  6. When the experimental group is worse than the control group beyond the criterion fixed in item 3, stop and report to the author, propose a plan to switch to pi-coding-agent parts based on the verification result of T24 item 7, and change only after the author confirms.
  7. **Repair loop continuation run** (author, 2026-11-28: "Use a 'continuation run' design: reuse the final states of the 'our version' group (loop off) from the main comparison, continue the repair loop for problems whose visible tests fail, and carry over the original results for problems that pass. If the current loop structure does not support continuation, first explain why and then give a quote."; design 3.11):
     - the experimental group saves, for every problem, the final state needed for continuation: `patch.diff`, the session JSONL, and the task image digest;
     - before the formal continuation run, first verify with an integration test on one smoke problem that it can continue from the saved final state (rebuild the container, apply the patch, restore the context from the session JSONL); if not supported, stop and explain why, then give a quote;
     - judge "visible tests" per design 3.11: problems that pass carry over their original results, and failed problems enter T27's repair loop; the loop uses only tests visible to the agent (T27 item 8);
     - problems for which no reproduction test failing on the base commit can be written are counted and listed separately, handled per design 3.11.
  8. **Continuation run report** (author, 2026-11-28: "Report the paired results (McNemar / paired bootstrap confidence intervals) and the average cost per successful fix."): the continuation group and the experimental group are paired problem by problem, reporting the McNemar test and paired bootstrap confidence intervals, the average cost per successful fix (defined in the plan), the round distribution, and the number of problems where "visible tests pass but hidden tests fail" (S15); do not write "up X%".
- **Note (2026-11-29, author)**: do not switch to a step-by-step ablation for now; leave the acceptance criteria as they are until the baseline and noise floor data are in. At that point, design it as follows; "the goal is to cut the ablation cost to a small fraction of the original quote" (author's words):
  - a. The repeated runs of the noise floor serve directly as T28's baseline data; the baseline is not run again.
  - b. The contribution of compression to cost is estimated by offline replay with context-replay.py on the traces of "our version" (masking on / off), with the report noting "assuming the trajectory does not change".
  - c. Ablation is done only if the difference between "our version vs the pi baseline" exceeds the noise floor; if it is within the noise range, the conclusion is recorded as "no measurable difference" and no ablation is done.
  - d. When online ablation is needed, run it only on problems where the groups disagree (the two groups' results differ, or the cost difference exceeds the noise), reporting the problem count and price first.
  - Reference group (author, 2026-11-29, "assess feasibility only, don't run it yet"): pi-agent-core + bash tool only (the mini-SWE-agent setup). Feasibility assessment (2026-11-29, AI): the SWE-bench Bash Only data (mini-SWE-agent's Verified submissions in SWE-bench/experiments) contains neither Qwen3.6-35B-A3B nor any Qwen3-30B-class model; the Qwen family has only Qwen3-Coder-480B-A35B (55.4%, 15/30 on dev-v1) and Qwen2.5-Coder-32B (9.0%, 3/30), and the closest open-source model of the same size class is Devstral Small 2512 (56.4%, 16/30). Qwen3-Coder-480B-A35B is not on the Bailian pricing page (checked on 2026-11-29 at help.aliyun.com/zh/model-studio/model-pricing), so a same-model comparison cannot be done on our model service, and no quote is given for now.
- **Acceptance criteria added by 020** (confirmed by the author, 2026-11-29):
  9. **Three-group same-model comparison**: the experimental group (core version), the control group (Claude Code connected to qwen3.6-35b-a3b, full version, version-pinned, isolated configuration directory), and the reference group ("core + bash only", a T24-2 artifact; how many problems to run is decided after the Claude Code smoke quote); the three groups share the same task prompt, tool-call limit, timeout, and problem list, written into one new frozen configuration file.
     - **Revised on 2026-11-29 by 021** (author, 2026-11-29: "2. Delete the 'core + bash only' reference group, agreed; note in the plan 'run it later if budget allows', not part of acceptance."): the reference group is cancelled, and T28 has two groups, experimental and control; "core + bash only" is run later if budget allows and is not part of acceptance; the "no compression" ablation point is provided by T24-S's baseline.
  10. **No network access**: Claude Code uses `--disallowedTools` to disable WebSearch and WebFetch; the task container's outbound traffic may reach only the model proxy (test: accessing the external network from inside the container fails); the report states the disabled tools and the reason (SWE-bench's fix PRs are publicly searchable, so network access would leak answers and also break "only the harness differs").
  11. **The same model proxy**: all groups go through the same model proxy; the container holds only a placeholder key, and the real key is only in the proxy; the proxy supports `/v1/messages`, injects temperature/top_p uniformly, logs every raw request and its usage, bills all groups on the same basis (including Claude Code's auxiliary calls), accumulates cost per task, and rejects requests once the per-problem limit is exceeded (proxy unit tests).
  12. **Interception and permissions**: the Claude Code group applies the same dangerous-command list through a PreToolUse hook; each group's interception count is written into the report; the report states the permission mode used in `-p` mode.
  13. **Matching the limits**: the tool-call limit is counted in number of calls; for the Claude Code group, the evaluation framework counts `tool_use` in stream-json and terminates at the limit, with `--max-turns` only as a backstop; the report states how the limits correspond.
  14. **Smoke test and quote**: before the formal run, smoke-test the Claude Code group on one medium-difficulty problem (15 minutes-1 hour); verify from the proxy logs whether `CLAUDE_CODE_MAX_CONTEXT_TOKENS` takes effect (at how many tokens automatic compression actually happens); start running only after quoting based on the measured smoke test. Report wording follows 020 item 9.
- **Whether evaluation is needed**: Yes, the paired comparison and repair loop continuation run on dev-v1
- **Required environment**: an x86 cloud server (report the cumulative estimate before renting); Docker; a model API key; Claude Code (version-pinned, currently 2.1.332); Bailian's Anthropic-compatible API
- **Plan**:
- **Implementation notes**:

## T29: Self-improvement version: Trace2Skill and the experience experiment set

- **Goal**: following Trace2Skill (arXiv 2603.25158), distill the execution traces of the accumulation segment offline into a skill directory, which takes effect after human review (PR); at the same time build the experience experiment set shared by T30 and T31 (018 decisions 3, 10; design 3.17.1).
- **Corresponding requirements**: R14, R5
- **Prerequisites**: T2, T24, T25
- **Input**: T2's evaluation framework, T24's runner, T25's session records; SWE-bench Verified
- **Output**: the experience experiment set (versioned), skill loading under core, the Trace2Skill pipeline, the first distilled skills and their PR, distillation records
- **Acceptance criteria**:
  1. **Experience experiment set**: built separately from the django problems in SWE-bench Verified, sorted by issue creation time, with the earlier segment as the accumulation segment and the later segment as the test segment; the size, the split point, and the handling of problems overlapping with dev-v1 are decided in the plan, with a quote before running; the task set is versioned.
  2. **Skill loading**: at task start, the runner reads the skill directory on the protected branch of the shared content repository and injects it into the context (core has no skill loading); the run snapshot records the version and hash of the skills actually loaded (test: skills on an unmerged branch are not loaded).
  3. Run the agent on the accumulation segment and collect execution traces (including judgment results); nothing from the test segment (problems, traces, reference patches, hidden tests) enters Trace2Skill's input (test).
  4. **Trace2Skill pipeline**: a sub-agent analyzing successes and a sub-agent analyzing failures each propose improvements, which are then consolidated and merged into one skill directory; each improvement comes with evidence pointing to specific trace records.
  5. **Program checks**: entries containing specific file names or patch content are rejected; any change written outside the skill directory is rejected; the "can never be modified" scope of design 3.17 likewise applies (test). Rejected entries and their reasons are written into the report.
  6. The distilled skills are submitted as a PR to the shared content repository and take effect only after human review and merge; the PR states what was changed and which traces it is based on.
  7. Before running, report **the cumulative estimate for all planned evaluations and its percentage of the total budget (under 100 USD, author, 2026-11-28)**, and after running, record the actual spend and update the cumulative total; all proposals (including rejected ones) are written into the report.
- **Whether evaluation is needed**: Yes; the effect is measured in T31's three-group comparison
- **Required environment**: same as T28; a shared content repository (hosting location confirmed with the author at kickoff)
- **Plan**:
- **Implementation notes**:

## T30: Long-term memory version

- **Goal**: after each task, the agent proposes memory entries online, which take effect automatically after program checks and are recalled in later tasks on the same repository (018 decision 10 and its erratum; design 3.15.12).
- **Corresponding requirements**: R13
- **Prerequisites**: T25, T29 (uses its experience experiment set)
- **Input**: T24's runner, T25's session records, T29's experience experiment set
- **Output**: memory service (MVP), memory proposal and expansion tools, memory snapshot and deletion commands, `contracts/memory.md` (MVP version)
- **Acceptance criteria**:
  1. At the end of a task the agent can propose memory entries (title, one-sentence description, body, evidence); the proposal tool produces only candidates, which take effect only after passing program checks (test).
  2. **Program checks**: the record the evidence points to must really exist in the session JSONL; entries containing specific file names or patch content are rejected; instruction-like content (skip tests, ignore rules, raise permissions, and so on) is rejected; rejected entries and their reasons are written into the session record (test).
  3. **Anti-poisoning** (author, 2026-11-28: "Anti-poisoning: ... at least require that memory can only be summarized from the agent's own execution results, and cannot directly copy the original ticket text."): evidence may only point to records of the agent's execution results in this task (tool calls and their results, judge results), and entries pointing to the ticket or user messages are rejected; entries whose body copies large passages of the original ticket text are rejected, with the criterion fixed in the plan (test: an entry copying a ticket paragraph verbatim and an entry based only on ticket messages are both rejected).
  4. Entries that pass the checks take effect automatically, without human review; they are isolated per repository and recalled only in later tasks on the same repository; they are stored as JSONL files on the deployment machine (agreed by the author, 2026-11-28) (test).
  5. **Provenance** (author, 2026-11-28: "Every memory must have a provenance: record which task and which round it came from. When a wrong memory is found, it must be possible to trace how it came about and to delete it individually."): each memory records the task ID and round that produced it; the corresponding session record can be located from the memory; a single entry can be deleted, after which it is no longer recalled, and the deletion is recorded (test).
  6. **Clearing and snapshots** (author, 2026-11-28: "During evaluation it must be possible to clear and pin memory: before each experiment group starts, memory is either cleared or loaded from a specified snapshot. The trace of every run must record which memory version was used, otherwise the results cannot be reproduced."): the memory store has a version identifier; it can be cleared, and specified snapshots can be saved and loaded; the run snapshot of each run records the memory version used and the IDs of the injected entries (test: loading the same snapshot twice injects the same content).
  7. **Recall**: at task start, the titles and one-sentence descriptions of the repository's active memories are injected as an appended message, without changing the system prompt; the agent can expand the full text by ID (test).
- **Whether evaluation is needed**: Yes; the effect is measured in T31's three-group comparison
- **Required environment**: same as T29
- **Plan**:
- **Implementation notes**:

## T31: Three-group comparison experiment

- **Goal**: before 12.15, run one three-group comparison of "no experience / long-term memory / self-improvement" on the experience experiment set (018 decision 10).
- **Corresponding requirements**: R2, R13, R14
- **Prerequisites**: T29, T30
- **Input**: T29's experience experiment set and merged skills, T30's memory service, T2's evaluation framework
- **Output**: three-group comparison evaluation report (`docs/evals/`)
- **Acceptance criteria**:
  1. The three groups have identical configuration except for the source of experience (engine, model, prompts, evaluation configuration; model version, temperature, round limit, and so on reference T2's frozen configuration; whether the repair loop is enabled is fixed in the plan); the configuration is written into the evaluation plan and listed item by item in the report.
  2. Evaluate grouped by repository and in order of issue creation time: before each group starts, memory is cleared or a specified snapshot is loaded (T30 item 6); the accumulation segment is used to accumulate experience (the long-term memory group writes online; the self-improvement group uses the skills distilled and merged by T29), and the test segment uses only problems from the same repository that have not been done; whether experience keeps being updated during the test segment is fixed in the plan before running.
  3. **Leak prevention**: none of the three groups' experience contains specific file names or patch content (the check records of T29 item 5 and T30 item 2 can be inspected); the test segment's reference patches and hidden tests do not enter any experience (check).
  4. The run snapshot records the skill version actually loaded and the memory entries injected in each run; before producing the report, first check that the snapshots match the groups.
  5. Report the three groups' success rates on the test segment (mean and variance when there are repetitions), tokens, cost, and failure types, with paired comparison problem by problem; when a cell cannot be measured, it is judged "uncertain" per design 3.11.
  6. **Statistical power reported honestly**: state the number of test-segment problems and repetitions, and the difference that can be distinguished at this scale (with about 20 test-segment problems run once each, differences of less than a dozen or so percentage points between two groups cannot be distinguished); do not write "up X%" (S12, S13).
  7. Before running, report **the cumulative estimate for all planned evaluations and its percentage of the total budget (under 100 USD, author, 2026-11-28)**, and after running, record the actual spend and update the cumulative total; results, including negative ones, are written honestly into `docs/evals/`.
- **Whether evaluation is needed**: Yes
- **Required environment**: same as T28
- **Plan**:
- **Implementation notes**:

## T32: Chat mode: single-repository code Q&A and Q&A evaluation set

- **Goal**: single-repository code Q&A on the web page, with the evidence in answers checkable by the program (018 decision 8; design 3.13).
- **Corresponding requirements**: R10, R12
- **Prerequisites**: T24, T26
- **Input**: T24's read-only tools and `Retriever`, T26's web service
- **Output**: chat mode page, find_definition and find_references tools, citation checking, a Q&A set of about 30 questions and its evaluation report
- **Acceptance criteria**:
  1. At kickoff, state in the plan whose time this task takes away and the trade-offs (018 decision 8).
  2. The user selects one repository (at a fixed commit) and asks questions; only read-only tools are provided: grep (through `Retriever`), read_file, find_definition, find_references (using tree-sitter or ctags, decided at kickoff); there are no file-writing or bash tools (test). No call-chain tracing across repositories or services.
  3. Every piece of evidence in an answer is written as `repo@commit:file:line`; the program checks that each cited location appears in this session's tool results, and citations that do not appear are marked invalid on the page (test: fabricated citations are flagged).
  4. Calls that cannot be resolved (dynamic dispatch, external dependencies, and so on) are marked "unresolved/external", with no landing point given (test: using dynamic calls in the fixtures).
  5. find_definition and find_references have unit tests on the small fixtures repository; return values distinguish "complete / partial or truncated / failed" (design 3.13).
  6. Build a Q&A set of about 30 questions in-house (versioned), with each question annotated with the `file:line` of the reference answer; report three metrics: citation validity rate (computed automatically), answer hit rate, and citation support (scored by an LLM judge, first calibrated against human annotations, with the calibration results reported); write it into `docs/evals/`; before running, report **the cumulative estimate for all planned evaluations and its percentage of the total budget (under 100 USD, author, 2026-11-28)**, and after running, record the actual spend and update the cumulative total.
  7. The author can explain the interfaces, data flow, and streaming display, and how citation checking prevents fabricated landing points.
- **Whether evaluation is needed**: Yes (Q&A set)
- **Required environment**: same as T26; tree-sitter or ctags; a model API key
- **Plan**:
- **Implementation notes**:

---

T33 below was added on 2026-11-29 per `decisions/019-cross-repo-localize-single-repo-fix.md`, and in the MVP is placed after T28 and before T29.

## T33: Cross-repository bug fixing in task mode: locate across repositories, change only one repository

- **Goal**: bugs whose symptom is in the caller repository and whose root cause is in a depended-on repository (such as a shared SDK): the agent reads multiple repositories to locate the root cause, opens a single PR only against the target repository, and verifies with the caller's originally failing test (019; design 3.16.1).
- **Corresponding requirements**: R10, R15
- **Prerequisites**: T24, T26, T27
- **Input**: T24's tools (readable root set / writable root), T26's per-task container, T27's repair loop, judge, "submit PR" interface, and review page, T2's evaluation framework
- **Output**: creation and mounting of multi-repository tasks, cross-repository verification, a cross-repository evaluation set of about 5 problems and its evaluation report
- **Acceptance criteria** (items 1-5 are the author's original words from 2026-11-29; the text in parentheses is the execution criterion from the "parts proposed by the AI" in 019):
  1. The second repository is mounted read-only, and write operations are limited to the target repository (enforced by the tool layer). (read, edit, write, and search check after resolving symbolic links; bash is backstopped by the read-only mount. Test: a write to the read-only repository through a file tool is rejected with the reason stated; a write through bash fails because of the read-only mount.)
  2. The patched SDK is installed into the caller environment from a local path. (Test: what is imported in the caller environment is the code in the target repository's workspace.)
  3. Verification = the caller's originally failing test passes + all of the SDK's own tests pass. (The SDK's own tests follow the "no regression" rule of T27 acceptance 5: only tests that passed in the baseline are required to still pass. The reproduction test is written into the target repository and submitted with the PR; the caller tests used for scoring in evaluation are invisible to the agent during the repair loop, as in T27 acceptance 7 and 8.)
  4. The PR description states "root-cause fix / workaround" and the evidence.
  5. The evaluation set has about 5 problems, taken from real cases on GitHub where a downstream issue links to an upstream fix commit. (Python only at first; the commits of both repositories are pinned for each problem; this is only a capability demonstration, and the report does not compare success rates.)
  6. When the task is created, the user specifies the target repository and the read-only repositories; when the agent needs other repositories it can only make a suggestion and cannot expand its visible scope by itself (test).
  7. Before running the evaluation, report the cumulative estimate for all planned evaluations and its percentage of the total budget (under 100 USD).
- **Whether evaluation is needed**: Yes (about 5 problems, demonstrative)
- **Required environment**: same as T26 and T27; Docker environments with two repositories per problem; a model API key
- **Plan**:
- **Implementation notes**:
