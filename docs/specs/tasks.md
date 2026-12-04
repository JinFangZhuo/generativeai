# Task list (tasks)

> Responsibility: step-level work items, dependencies, acceptance criteria, and completion status. Acceptance criteria are defined only in this file; other documents only reference them.
> Status: `[ ]` not started   `[~]` in progress   `[x]` done (may be marked only after the author agrees)
> When each task starts, use writing-plans to break it into small tasks of about one hour each and write them into `docs/plans/`.
> On 2026-11-08 this was rewritten per "TypeScript as the main language" (`decisions/003`), the orchestration layer (`decisions/004`), the unified engine interface and 2×2 (`decisions/005`), and the first fine-tuning target (`decisions/006`). The old version is in git history.

## Progress overview

| ID | Task | Depends on | Status | Completion date | Notes |
|---|---|---|---|---|---|
| T1 | Integrate pi and the local model | None | [x] | 2026-11-25 | Acceptance 1-11 passed; walkthrough self-test 5/5; M3 and M5 become the first thing when T2 starts |
| T2 | Evaluation framework v1 and baseline | T1 | [ ] | | The task source must be decided before starting |
| T3 | Permissions, confirmation, and auditing | T2 | [ ] | | |
| T4 | Multi-user session service v1 | T3 | [ ] | | |
| T5 | Per-session sandbox | T4 | [ ] | | Milestone v0.5: apply for the winter-break internship at the end of November |
| T6 | Orchestration layer: ticket understanding and routing | T5, T8 | [ ] | | |
| T7 | Retrieval service: per-project retrieval implementation selection | T5 | [ ] | | |
| T8 | Unified login and approval workflow | T4 | [ ] | | |
| T9 | Workbench: task mode | T6, T8, T23 | [ ] | | |
| T10 | Workbench: chat mode | T9, T7 | [ ] | | |
| T11 | Workbench: review mode | T9 | [ ] | | |
| T12 | Claude Code adapter and 2×2 evaluation | T6, T7 | [ ] | | |
| T13 | Local deployment and fine-tuning: small ticket-understanding model | T6 | [ ] | | The data source must be decided before starting |
| T14 | Concurrency and reliability | T4, T5, T6 | [ ] | | |
| T15 | Sub-agents | T3, T5 | [ ] | | |
| T16 | Skill distribution and permissions | T3, T4 | [ ] | | |
| T17 | Observability | T4, T6, T9 | [ ] | | |
| T18 | Long-term memory v1 | T3, T4, T5, T8 | [ ] | | |
| T19 | Long-term memory v2 | T18, T7, T14 | [ ] | | |
| T20 | Long-term memory v3 | T19 | [ ] | | |
| T21 | Self-improvement loop (RSI) | T2, T6, T7, T8, T9, T16, T19, T23 | [ ] | | |
| T22 | Wrap-up | T1-T21, T23 | [ ] | | Milestone v1.0; K8s is conditional, see T22 |
| T23 | Orchestration layer: bug repair loop | T6 | [ ] | | Added 2026-11-21 (016); numbering is not shifted, recommended order is after T6 and before T9 |

- **Proceed by dependency, not strictly by number**: do only one task at a time whose prerequisites are satisfied, and move to the next only after passing the wrap-up gate and obtaining the author's agreement.
- Recommended order:
  - Before the end of November (v0.5): T1 → T2 → T3 → T4 → T5.
  - After that: T8 → T6 → T23 → T7 → T9 → T10 → T11 → T12 → T13. Note that T8 (unified login and approval) must come before T6 (orchestration layer), because T6 depends on the approval workflow; T23 (repair loop) follows T6 immediately, and T9 depends on it.
  - After that: T14 → T15 → T16 → T17 → T18 → T19 → T20 → T21 → T22; the order among T14-T21 may be adjusted by the author, but dependencies must be satisfied (for example T19 depends on T14, and T21 depends on T16, T19, and T23).
- **Numbering note**: T23 is a task added on 2026-11-21. Numbering is not shifted because decision records are append-only and existing records already reference T7-T21.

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
  3. pi completes a task through configuration using the API version of one Qwen primary model candidate (the other candidate is connected and compared in T2); also try to complete one task with a small Qwen model deployed via Ollama on the Mac, and record the result honestly; if the small model cannot complete it, that is not a blocker; switching between API and local changes only configuration, not code. Verify before starting: which platform offers an API for the candidate models (Alibaba Cloud Bailian, SiliconFlow, etc.), the prices, whether tool calling works correctly when called through pi, and each model's training cutoff date; write the results into the implementation notes, and pin the model versions.
  4. On the small repository in `tests/fixtures/`, for 5 questions of the form "where is a certain function called": the API version of the Qwen primary model candidate answers all correctly; record the local small model's results honestly. Both go into the implementation notes.
  5. A running task can be cancelled, and the engine instance is cleaned up correctly (test).
  6. pi is brought in as a version-pinned dependency, without modifying or forking its source (S3).
  7. Turn off pi's automatic discovery of `AGENTS.md`; instead the platform reads `AGENTS.md` from the protected branch on which the task branch is based and provides it through `resourceLoader`; modifying `AGENTS.md` on the task branch does not change the rules pi receives (test).
  8. Do not load the repository's `.pi/` resources (configuration, prompt appends, extensions, skills): place an extension in `.pi/extensions/` in the test repository, and it is not loaded or executed (test). The specific switch is verified when starting; if it cannot be done, stop and report.
  9. When starting, verify the configuration method of pi-coding-agent's built-in MCP client (depending on `@earendil-works/pi-mcp`) and write the result into the implementation notes; if unavailable, stop and report (affects T3, T7, T12).
  10. `AGENTS.md` is read by the caller and passed to the runner as context files in the startup parameters (with the source repository noted, multiple supported), and provided to pi through `resourceLoader`; the runner itself does not read rules from git references inside the sandbox (test: modifying `AGENTS.md` on a local branch inside the sandbox does not change the rules pi receives). In this task the caller reads from local git references; from T5 the platform reads from the protected branch in Gitea.
  11. **Run snapshot**: the `run.started` event reports the engine name and version, the model provider and ID, and the rule files actually injected (repository, path, source commit, sha256); the rule file list is read back by the runner from what the loader actually loaded and is not copied from the startup parameters (test: the hashes match the file contents at the base reference; a tampered `AGENTS.md` on the task branch does not appear in the list). See `decisions/016-repair-loop-and-rsi-refinements.md`.
- **Whether evaluation is needed**: No. Before T1 there is no agent behavior to compare; the evaluation framework is established in T2; the five-question run in acceptance 4 is used only for acceptance and does not count as a formal evaluation, so item 3 of workflow 3.4 does not apply. That item applies to formal evaluations from T2.
- **Required environment**: Node.js ≥ 22.19; pi; a local inference tool on the Mac (such as Ollama) and a Qwen model; an external model API key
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
- **T1 carry-over (the first thing when starting)**: fix T1 overall review M3 - a diagnostic file that cannot be opened is not reported until cleanup, and the tool may already have executed. Handle it per the reproduction test, findings, and the A2+3 plan in "Deferred to T2: M3" of `docs/reviews/step01-pi-integration.md`, changing the contract first (the open deadline) and then the code (author decision 2026-11-25). Also add an anti-drift test for `piResolve` in `scripts/t1-real-run.ts` (following pi 1.5.1 path rules) (overall review M5, must be added before upgrading pi).
- **Required environment**: Docker; x86 cloud server (formal evaluation, report the estimated spend before renting); model API key; local model; the training cutoff dates of the models used (the baseline strong model is Kimi K2.6, see decisions/015); the evaluation framework uses Python
- **Plan**:
- **Implementation notes**:

## T3: Permissions, confirmation, and auditing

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
