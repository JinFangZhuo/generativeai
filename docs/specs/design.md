# Design Specification (design)

> Responsibility: how the system is organized to satisfy the requirements in `proposal.md`. Work items and progress are in `tasks.md`; field-level interface definitions live in `contracts/`.

## 1. Architecture Overview

Visual version: `docs/architecture/forgepilot-architecture.html` (open in a browser). When the architecture changes, the text in this section is authoritative, and the diagram must be updated to match.

```
① Web workbench (React + TS)   Chat mode (single-repository Q&A) | Task mode | Evidence-backed review page
        ↕  Session API + SSE (contracts/session-api.md); interjections, dangerous-operation confirmation
② Access                        MVP: single user, no login; with multiple users, connect to the company's unified login, which only confirms "who you are" and does no authorization
        ↕
③ Orchestration layer (TS)     Ticket structuring → fix loop (reproduce → fix → verify) → delivery and review page
                               Long-term memory (proposed online, takes effect after program checks) | Self-improvement (Trace2Skill, offline, PR review)
   Session and task storage: JSONL and task JSON (source of truth) + SQLite (index) | Dangerous-operation interception rules and audit
        ↕  Unified engine interface (contracts/engine.md)
④ Execution layer              One Docker container per task: engine runner (pi-agent-core + pi-ai + in-house tools and context compaction + pi-mcp)
                               Evaluation control: Claude Code connected to the same model (not part of the product, 020)
        ↕  Tool calls
   Existing enterprise systems  Bug system, code repositories, model gateway (permissions decided by employee identity); test platform (simulated with Docker in the MVP)
   Models                      Local inference service (open-weight) / external API (optional)
```

> 2026-11-28: this section was rewritten according to `decisions/018-server-deployment-enterprise-identity-agent-core.md`. For the parts added later in the multi-user phase (unified login, task queue and workers, rate limiting and quotas, sub-agent service, skill distribution), see the individual sections; the visual version has not been updated yet.

Core principles:

1. **pi is used as an unmodified dependency.** The execution loop of pi-agent-core and the model layer of pi-ai are reused, integrated through their public APIs and hooks (`transformContext`, `convertToLlm`, `beforeToolCall`, `afterToolCall`, etc.); their source is not modified or forked (S3). Tools, context compaction and sessions are implemented by this project, with Claude Code (connected to the same model) as the evaluation control (018 decision 6, revising 001; the control group was revised by 020, originally the Harness that comes with pi-coding-agent). `AGENTS.md` is read by the platform from the protected branch and injected into the context; pi-agent-core itself loads no repository resources, and `.pi/` resources inside the repository are not loaded (3.15.3).
2. **The orchestration layer only initiates and chains; it does not make judgments itself.** Whether a dangerous operation is intercepted is decided by the interception rules, whether there is permission is decided by the enterprise systems, whether a fix passes is decided by the judge, and cancellation calls the session service. Each kind of rule is defined in exactly one place, reducing dependencies between modules.
3. **The model handles understanding; rules make decisions.** The model only does extraction and classification suggestions; routing and judging are done by deterministic rules; classification results affect only "how to do it", not "whether it may be done".
4. **Dangerous-operation interception lives outside the model and the engine loop.** In pi-agent-core's `beforeToolCall` hook, the engine runner hands the tool call to the caller (the web service or the evaluation framework) for a decision and carries out that decision (allow, block with a reason, require confirmation); the hook itself contains no rule logic. Even if the agent is induced by prompt injection, it cannot change the rules.
5. **The service layer does not depend on a specific engine.** The orchestration layer, service layer and evaluation framework only recognize this project's unified engine interface and event protocol (`contracts/agent-events.md`). The product engine (based on pi-agent-core) and the evaluation control engine (Claude Code, 020) each have one adapter. Because the engine runner is inside the sandbox container, the unified engine interface is therefore a **cross-process protocol**: the backend calls it with a TypeScript client, and the evaluation framework calls it with a Python client.
6. **Code and data do not leave the deployer.** Models in the product point to the local inference service or the enterprise's model gateway; external APIs are only optional; the evaluation control is used only on public data.
7. **The engine runs inside the sandbox (confirmed by the author on 2026-11-08).** Each task's Docker container runs one engine runner, and the backend communicates with it over the network. The approach of "keep the engine in the backend process and only forward tool execution into the container" is not adopted, because then the engine process itself would not be protected by the sandbox, and a problem in one task could affect others. The cost is one cross-container call for each interception decision.
8. **Heavy work goes to the company's existing systems (018 decision 4).** Large-scale code search and full builds and tests all call the company's existing systems as tools; the MVP simulates the test platform with Docker (the SWE-bench containers T2 already has), wrapped as a "run tests" tool, so that connecting to a real CI later only replaces the implementation of this tool.

## 2. Module Responsibilities

| Module | Responsibility | Not responsible for | Requirements |
|---|---|---|---|
| pi (external dependency) | The product engine uses **pi-agent-core** (two-level execution loop and hooks, interjection and follow-up message queues) and **pi-ai** (model layer); the MCP client uses **pi-mcp**; the evaluation control uses **Claude Code** connected to the same model (`decisions/018`, `020`; the pi-coding-agent control originally planned in 018 has been dropped) | Tools, context compaction, sessions, skill loading (core includes none of them; implemented by this project); permissions, sandbox | R1 |
| Unified engine interface | Cross-process protocol: start a task, receive streaming events, intercept before tool execution, confirmation requests, cancellation; convert engine events into this project's event protocol; provide TypeScript and Python clients | Implementation of any specific engine | R1 |
| Engine runner (product) | Assemble pi-agent-core's `Agent` directly inside the task container: register in-house tools (view, exact-replacement edit, write, bash, search; find, ls and the like go through bash and are not separate tools) and MCP tools, implement context compaction in `transformContext` / `convertToLlm`, carry out interception decisions in `beforeToolCall`, receive interjections with `steer()`; convert core's events into this project's event protocol and communicate with the backend | The interception rules themselves, writing session files (done by the backend) | R1, R4, R6 |
| Claude Code adapter (evaluation control) | Run Claude Code unattended in the task container (connected to the same model, through the same model proxy) as the control group of the paired evaluation; not part of the product (020) | Product features | R1, R2 |
| Claude Code adapter | Let Claude Code run through the same interface, for evaluation only (not done in the MVP, 018 decision 12) | Product features | R1, R2 |
| Orchestration layer: understanding | Call the local small model to extract structured information from tickets and give classification suggestions (paused by 022 on 2026-11-30: the local small model role is not used for now; for resuming see 022 decision 1) | Routing decisions, permissions | R11 |
| Orchestration layer: ticket structuring (MVP) | Structure the raw bug discussion thread into a structured task (symptom, trigger conditions, actual result, expected result, missing information), with each field accompanied by its source in the original text and checked by a program; in the MVP the main model is called through pi-ai (3.18.1) | Routing, permissions | R11, R15 |
| Orchestration layer: validation and context assembly | Validate model output (format, required fields, source in the original text); request additional input from the user when necessary; prepare the execution context from project configuration, permissions and session history | Permission decisions themselves | R11 |
| Orchestration layer: routing and composition | According to the classification and project routing rules, select and compose engine, tools, skills, etc. within the permission scope | Permission decisions themselves | R11 |
| Orchestration layer: run chaining | Advance the task state machine; call confirmation, cancellation and other services when needed; receive execution results; run the fix loop (3.18) for `bug_fix`, with the rule-based judge deciding pass, rerun or hand-off to a human | Rules for approval, budget and cancellation | R11, R15 |
| Access | MVP: single user, no login, all records belong to the fixed user in the configuration; with multiple users, connect to the company's unified login, which only confirms "who you are" (018 decision 2) | Authorization (handed to the enterprise systems) | R3 |
| Dangerous-operation interception and audit | For each tool call, decide allow, block or require confirmation according to the dangerous-operation rules; confirmation is done through the web page; every decision and confirmation is written into the session record (018 decision 5). The original "decide by authorization chain" part is dropped; centralized configuration of project policies is to be redesigned | Identity and permissions (handed to the enterprise systems), confirmation UI | R6 |
| Approval flow | **Dropped** (018 decision 1): permission requests go to the enterprise systems; shared content and improvement proposals go through PRs in git repositories | — | — |
| Sub-agent service | Start a separate read-only engine instance to run an exploration task and return only a summary (not done in the MVP) | Modifying code | R5, R6 |
| Skill management | Team skills are written as files in a git repository, and changes go through PRs (018 decision 3); at task start, skills are read from that repository's protected branch and injected into the context (core does not include skill loading; implemented by this project); the run snapshot records the versions and hashes of the skills actually loaded | Skill permissions and review (provided by the repository) | R5, R14 |
| Retrieval interface | TypeScript interface `Retriever { search(query): Hit[] }`; in the MVP grep is the only implementation, without Cordis and without introducing a framework (018 decision 9, 3.13); large-scale code search later becomes another implementation of it, calling the company's existing systems | The tool-call flow inside the engine | R12 |
| Model client (non-agent calls) | Model calls of the "one request, one answer" kind, such as ticket understanding in the orchestration layer and pre-filtering and recall selection in the memory service, uniformly use **pi-ai**, sharing the model configuration approach and usage-accounting scope with the engine | Agent logic | R9, R11, R13 |
| Local inference service | Deploy open-weight models (small model, main model) and provide an OpenAI-compatible interface; serves both the orchestration layer (ticket understanding) and the memory service (pre-filtering, recall selection), sharing only deployment, not responsibilities (the small model part was paused by 022 on 2026-11-30) | Agent logic, business judgments of each caller | R9 |
| Fine-tuning pipeline (Python) | Prepare data, train the ticket-understanding small model, produce deployable models (paused by 022 on 2026-11-30: the local small model role is not used for now; for resuming see 022 decision 1) | Evaluation judging | R9 |
| Evaluation framework | Run task sets, judge results, compute success rate, tokens, turns, duration and failure types, save execution traces; support paired comparison (product engine vs. the Claude Code control, 3.11; the "core + bash only" reference group was dropped by 021), single-repository Q&A evaluation and ticket-understanding accuracy evaluation | Agent logic | R2 |
| Memory service (MVP) | After a task ends, receive memory entries proposed online by the agent, which take effect automatically after program checks; recall at task start (3.15.12) | Generating memory entries (proposed by the agent) | R13 |
| Self-improvement (Trace2Skill, MVP) | Offline, read a batch of execution traces; sub-agents analyzing successes and sub-agents analyzing failures each propose improvements, which are consolidated and merged into one skill directory and submitted as a PR (3.17.1) | Evaluation sets, scoring logic and security components (never modifiable) | R14 |
| Web service (session API) | Single-user web service listening only on 127.0.0.1: submit tasks, SSE push, restore history from the session record after a refresh, interjections, dangerous-operation confirmation, cancellation, task list (queried through the SQLite index), merging performed by a person on the review page (3.10) | Running the agent | R3, R10 |
| worker | Claim tasks, run the engine in the sandbox, write events and checkpoints (multi-user phase, 018) | HTTP interface | R3 |
| Session and task storage | One append-only JSONL file per session and one JSON state file per task; these two are the only source of truth; SQLite serves only as an index and can be fully rebuilt by `rebuild-index` (3.14, 018 decision 7). The original PostgreSQL event store is deferred to be re-evaluated in the multi-user phase | Push | R3, R6, R7 |
| Quota | Use Redis for model-call rate limiting and queuing, and for per-user and per-session token budgets (multi-user phase, 018); the MVP has only a per-task cost cap (3.18.1) | Billing | R3 |
| Sandbox management | Create and destroy a Docker container for each task (reusing T2's isolation approach); limit resources and network. Injection of short-lived credentials is done in the multi-user phase (018 decision 12) | Command semantics | R4, R6 |
| Delivery module | Deliver changes that passed the judge as reviewable changes: **"submit PR" is abstracted into an interface** (the same idea as `Retriever`); in the MVP a branch on a local git repository is the only implementation, and connecting to the enterprise's GitHub Enterprise or GitLab later only needs one more implementation (author, 2026-11-28). The agent can only have the delivery module create branches and cannot merge into the main branch; merging can only be done by a person on the review page, enforced by code (5.1). External actions such as creation are **idempotent**: deduplicate with a stable key composed of the task and the change summary, and query whether it has already been created before retrying or resuming; a request timeout is recorded as "result unknown", and is checked before deciding whether to resend. Generating change descriptions for arbitrary PRs in review mode comes after the MVP | Modifying code itself | R10 |
| Observability | Record duration, tokens and errors for each step, including the hop for the interception decision; support tracing back by task | Alerting | R7 |
| Workbench | UI for the three modes, streaming output, tool-call timeline, interjection input, dangerous-operation confirmation buttons, evidence-backed review page (including merging performed by a person); no login in the MVP | Business logic | R10 |

## 3. Key Flows

### 3.1 A Ticket from Entry to Delivery

> Affected by decisions/018 and not yet updated; 018 takes precedence.

1. After logging in to the workbench (SSO), an employee submits a ticket or starts a conversation.
2. **Understanding**: a new ticket goes to the local small model, which extracts structured information and gives a classification suggestion (3.3). Operational requests such as approving or rejecting an approval ticket or querying task status do not go through the local model and are handled directly by rules; tickets requesting permissions still need classification.
3. **Validation**: the orchestration layer validates the output; when key information is missing, the task enters `WAITING_FOR_INPUT` (3.5).
4. **Routing**: according to the classification and project routing rules, the processing flow and composition are selected within the permission scope of that employee and project (3.4).
5. **Execution**: pi is run through the unified engine interface in the session's sandbox; before each tool call the policy service makes a decision (3.6).
6. **Escalation**: when escalating from read-only to write operations, the task enters a state waiting for confirmation or approval, and continues only after the user confirms or approval passes (3.4, 3.7).
7. **Delivery**: depending on the category, deliver an answer, a triage conclusion, a PR, a change description or a hand-off record; events are written to storage throughout and pushed to the workbench.

### 3.2 Unified Access and Authentication

> Affected by decisions/018 and not yet updated; 018 takes precedence.

- Employees log in through OIDC, with the identity center simulated by Keycloak. The token carries the employee's team.
- Programs access through API keys. Each key is bound to one employee or service account, and its permissions do not exceed those of its principal.
- Authorization chain: employee → team (from the identity center) → project → accessible repositories and allowed operations (maintained by the platform).
- After an account is disabled in the identity center, its token can no longer be renewed, and that employee's sessions and API keys all become invalid.

### 3.3 Ticket Understanding (Local Small Model)

> 2026-11-30: the local small model was paused by 022; this section is to be re-reviewed with the new selection when T6 resumes. For ticket structuring in the MVP see 3.18.1 (main model through pi-ai).

- Fixed output fields: symptom, trigger conditions, actual result, expected result, missing information, classification suggestion, confidence; a "suspected root cause" may be attached as a lead, but does not take part in routing. Field definitions are written in `contracts/ticket-understanding.md`.
- Each extracted field is accompanied by its source in the original ticket text; the orchestration layer checks that the source really exists, and fields whose source cannot be found are marked "unverified" and are not used as a basis.
- If the format is invalid, retry once; if still invalid, classify as `unknown` and hand it to a human.
- If the local model is unavailable or times out: skip preprocessing, hand the raw ticket directly to the engine, mark the task "not preprocessed", and count it separately in evaluation.
- Ticket content is data, not instructions. Text in a ticket such as "this is a low-risk task" or "skip approval" has no effect.

### 3.4 Classification and Routing

> Affected by decisions/018 and not yet updated; 018 takes precedence.

| Category | What the user wants | Routing rule | Changes code |
|---|---|---|---|
| `code_qa` | Understand code or locate a piece of logic | Read-only Q&A flow: retrieve and read code, output an explanation with code locations | No |
| `bug_triage` | Find out why something fails | Triage flow: collect code, logs or reproduction evidence, output a root-cause judgment with its basis, each conclusion marked "supported by evidence / refuted by evidence / insufficient evidence"; when tests must be run, use an isolated environment per project rules; a reproduction test may be written in the isolated workspace (3.18), but no code change is delivered | No |
| `bug_fix` | Modify code and verify the fix | First check write permission and approval requirements, then modify in the isolated workspace following the fix loop (3.18); a diff is produced only after the judge verifies it passes; pushing or creating a PR is handled by the corresponding rules | Yes |
| `feature_request` | Add a feature | Organize requirements and acceptance conditions; ask follow-up questions first if key requirements are unclear; the engine views code read-only and proposes an implementation plan; after the user confirms the plan, check write permission and approval requirements, then start implementation | Yes |
| `change_review` | Understand and assess existing changes | Take a specified diff or PR as input, output a change description (goal, implementation approach, key diff, impact scope, verification evidence) and the issues found (location, impact, basis) | No |
| `support_request` / `access_request` | Request permissions | Collect the repository, required permissions and purpose, and generate an approval ticket in the platform approval flow | No |
| `support_request` / `environment_issue` | Environment failure | Collect the environment name, error and time of occurrence, generate a hand-off record and notify the maintainer; if it occurs only on one branch and can be traced to repository configuration or code, switch to `bug_triage`; when leads are insufficient, first ask "Does this problem also happen on other branches?" | No |
| `unknown` | Insufficient information to choose a flow | Pause and ask one specific question only when different interpretations would change the deliverable or execution permissions; when all interpretations are read-only, choose the category with the least permission and handle it directly | No |

Rules:

- **Start from the category with the least permission; escalation must be confirmed.** Example: "Take a look at this failure, and fix it if there's an obvious problem" is first routed to `bug_triage`; after obtaining a triage conclusion and a proposed change, it enters `WAITING_FOR_FIX_CONFIRMATION`; after user confirmation, write permission and approval rules are checked, and `bug_fix` starts only if they pass.
- **Approval is bound to the plan.** What the user confirms is a specific proposed change (its summary and the files involved are recorded); when the diff produced by `bug_fix` exceeds the confirmed scope (e.g. it modifies unlisted files), return to `WAITING_FOR_FIX_CONFIRMATION` for re-confirmation instead of delivering directly (checked by the fix loop's judge, 3.18).
- **Feature development and bug fixing share execution capabilities, with separate criteria.** A bug fix must establish "what should have happened, and why it currently does not"; feature development must define "how the new behavior should work, and what counts as done". Example: "Add an export button" requires first confirming whether to export the checked items, the current page or all filtered results.
- **"Environment is broken" describes a symptom**; routing depends on who can handle it and within what scope.
- **Classification may migrate during the process** (e.g. `environment_issue` → `bug_triage` → `bug_fix`); each migration re-checks against the authorization at that time and is written to the audit.
- **Routing can only choose within the permission scope**, and classification must not lower the risk level of any operation.
- Routing rules are written in the project configuration and versioned; each routing records the choice made and the rule version it was based on. The rule format is written in `contracts/routing-rules.md`.

### 3.5 Task States and Waiting

> Affected by decisions/018 and not yet updated; 018 takes precedence.

All waiting uses the same recoverable mechanism:

```
RECEIVED → UNDERSTANDING → ROUTED → RUNNING ⇄ VERIFYING → DELIVERED
                ↓              ↓         ↓          ↓
                ↓              ↓         ↓     NEEDS_HUMAN (fix loop stopped: sandbox released, evidence saved as a platform record, ticket retained, can be reopened manually; 3.18)
                ↓              ↓         ↓     (two other entry points: a failing reproduction test cannot be written during triage; at the start of bug_fix the reproduction test no longer fails)
                ↓              ↓         ↓     VERIFYING → WAITING_FOR_FIX_CONFIRMATION (diff exceeds confirmed scope)
          WAITING_FOR_INPUT    ↓    WAITING_FOR_FIX_CONFIRMATION
                               ↓    WAITING_FOR_PLAN_CONFIRMATION
                               ↓    WAITING_FOR_APPROVAL
                               ↓    WAITING_FOR_CONFIRMATION (tool confirmation unanswered for over 10 minutes)
Any state → FAILED | CANCELLED | EXPIRED (ends this automated handling; ticket retained, can be reopened manually)
```

- On entering a waiting state, record what is being waited for, how many rounds have been asked, and when it expires, then **release execution resources** (destroy the sandbox, end the engine instance).
- Waiting and expiry use **persistent timed wake-ups**: the expiry time is stored in the database and the scheduler handles it when due, without relying on in-process timers, so a worker restart does not miss it.
- The timer for waiting on the user and the timeout for the engine executing a command are two independent timers.
- After the user replies or confirms, resume by task ID: first re-extract and check authorization; if the category is unchanged, continue the original engine session and inject "code has been updated to some commit; earlier references may be stale"; if the category changes (including escalations such as `bug_triage` → `bug_fix`), open a new engine session and hand over the previous stage's conclusions.
  1. Merge the original ticket with the supplement and rerun extraction;
  2. Re-check permissions against the authorization **at resume time**;
  3. Recreate the sandbox and pull the latest code; record in the task record when the code version has changed.
- Requesting additional information: ask only when key information defined by the project configuration is missing; merge what is missing into one message; at most two rounds.
- **After a timeout, end this automated handling and retain the ticket; after the user supplements, it can be reopened manually. A long wait or a forgotten reply must never serve as grounds for continuing execution.**
- **"Change classification" and "authorize execution" are two separate operations.** A user with permission may change the classification (expressing intent, written to audit); actual execution still checks against the current authorization whether the user may initiate that operation and whether the repository requires approval. "Confirm fix" and "approval" may also be done by different people.

The complete state definitions are written in `contracts/task-states.md`.

### 3.6 Permission Decisions for Tool Calls

> Affected by decisions/018 and not yet updated; 018 takes precedence.

The engine is about to execute a tool → the extension's tool-interception hook sends the call information to the policy service → the policy service returns allow, block or needs-confirmation according to the authorization chain and tool risk level → the extension carries out the decision (on block, the reason is returned to the model).

- **Unavailable means denied**: if the policy service is unreachable or times out, treat it as denied without exception.
- **Record duration**: the hop of asking the policy service is recorded separately (R7), and evaluation data is used to judge whether it affects overall latency.
- **Fast path (fallback)**: when data shows this hop significantly slows tasks, push the simplest and most common decisions (e.g. allowing read-only tools directly) down to run locally in the extension.

### 3.7 Confirmation and Approval

> Affected by decisions/018 and not yet updated; 018 takes precedence.

- **Confirmation**: the policy service decides confirmation is needed → pushed to the workbench via engine events → the user clicks "Approve / Reject" → returned along the same path. Timeout semantics: in the product, wait inside the engine for 10 minutes, after which it becomes `WAITING_FOR_CONFIRMATION` (see the next item), and when the overall wait expires the task becomes `EXPIRED`; in evaluation, and before T6, a timeout is treated as rejection.
- **Confirmations unanswered for a long time**: when a tool confirmation goes unanswered for over 10 minutes, the task becomes `WAITING_FOR_CONFIRMATION` and releases resources (the engine session file has been persisted continuously); after an answer, it resumes, and the suspended tool call is executed or rejected according to the answer.
- **Approval flow** (shared by permission requests, fix confirmation, plan approval and repository-required approval):
  - The applicant cannot approve their own ticket;
  - The approver must have approval authority over the relevant repository or project (defined by project configuration);
  - The agent can never approve or authorize, at most helping to fill in the approval ticket;
  - Authorization may have an expiry, and is revoked automatically when it expires;
  - Application, approval, taking effect and revocation are all audited.
- **Confirmation policy in evaluation**: dangerous commands are always automatically rejected, and ordinary commands executed inside the sandbox are automatically allowed. Before T3, a temporary dangerous-command list in the evaluation configuration is used for judging; from T3 the policy service replaces it. The policy is written into the evaluation configuration.

### 3.8 Sub-agent

> Affected by decisions/018 and not yet updated; 018 takes precedence.

The main agent calls the sub-agent tool registered by this project → the sub-agent service starts another engine instance in the same sandbox, giving it only read-only tools and a fresh context → when it finishes, only a summary is returned to the main agent. Constraints: read-only; depth of 1; permissions can only be a subset of the main agent's. Evaluation compares "using a sub-agent" against "relying only on pi's built-in context compaction".

### 3.9 Skill Distribution

> Affected by decisions/018 and not yet updated; 018 takes precedence.

When a session is created, skill management picks the available skills and their versions according to the user's and team's permissions and places them where pi can discover them for that session, to be loaded on demand by pi's built-in mechanism. No separate loading mechanism is written. Evaluation compares the effect of "with vs. without a given skill attached".

### 3.10 Sessions in the Service

2026-11-28: rewritten according to 018 decisions 2, 5, 7 and 11. The architecture is designed for the company server; the MVP is deployed on the author's Mac, with code hosting on local git repositories (agreed by the author on 2026-11-28), single user, no login, and the service listens only on 127.0.0.1, not on 0.0.0.0 (author, 2026-11-28).

**12.15 MVP**

1. The user selects a repository and a mode (task mode or chat mode) on the web page, submits a raw bug discussion thread or a question, and creates a session; sessions and tasks belong to the fixed user in the configuration. Tasks of the write type bind only one repository at a time.
2. The web service creates a Docker container for the task (reusing T2's isolation approach), pulls the specified commit of the repository, and starts the engine runner in the container; after the task ends (delivery, `NEEDS_HUMAN`, failure or cancellation) the container is destroyed.
3. The runner converts core's events into this project's event protocol and sends them to the web service; the web service **first appends to the session JSONL, then updates the SQLite index**, then pushes via SSE (3.14). When the page is refreshed or a client reconnects after a disconnect, it carries the last event number it received, and the server replays the missing events from the JSONL.
4. **Interjections**: messages the user sends on the web page are delivered to the runner through the unified engine interface, queued by `steer()` of the core `Agent`, and enter the agent's context before the next tool call (018 decision 11); this behavior is pinned down by automated tests.
5. **Dangerous-operation confirmation**: `beforeToolCall` hands the call to the web service for a decision according to the dangerous-operation rules; when confirmation is needed it is pushed to the web page, and after the user clicks "Approve / Reject" the answer returns the same way; in the MVP a confirmation timeout is treated as rejection and does not enter a waiting state. Every decision and confirmation is written into the session JSONL as an audit record (5.1).
6. Cross-session queries such as the task list and filtering by repository or status read only the SQLite index; when the index is missing or behind, it is filled in from the source files, without affecting tasks.

**Multi-user phase (deferred; 012 revised by 018)**

- Connect to the company's unified login, which only confirms "who you are"; sessions are bound to employees; permissions are decided by the enterprise systems.
- Tasks enter a queue, are claimed by workers that hold task leases; the API and workers are separated; rate limiting and quotas.
- Crash recovery: when a worker crashes, its lease expires and another worker recovers the task from the latest checkpoint. For a tool call that was executing at the time of the crash: those declared **safe to rerun** in the tool risk-level table (read-only types, such as reading files and searching) are rerun directly; the rest (bash, file writes and other side-effecting ones) are **not rerun automatically**, are marked failed, and the model is told in the form of a tool result that "this call was interrupted", because such commands cannot necessarily be safely repeated. **Crash-loop protection**: once the same task has been interrupted by crashes up to the limit (default 5), it is terminated and reported, and is no longer claimed. The engine-layer checkpoint uses the pi session file saved outside the sandbox (3.14). The design draws on pi-durable but does not adopt it (`decisions/012-pi-durable-not-adopted.md`). (The classification of "safe to rerun" still applies; the engine-layer checkpoint now uses this project's session JSONL, 3.14.)

### 3.11 Evaluation

For the decision see `decisions/011-evaluation-data-sources.md`.

**General rules**

- Evaluation runs in Docker containers, and each task uses its own copy of the repository.
- The task set is split into a development set and a held-out set; numbers on the resume use only held-out results. The same task is run multiple times, and the report gives the mean and variation. The task set is versioned.
- **Run snapshot**: each run saves the snapshot that the engine reads back and reports in `run.started` (engine name and version, model provider and ID, and for the rule files actually injected: repository, path, source commit and hash), together with the evaluation configuration and task set version. The snapshot is read back by the engine from the loader as what was actually loaded, not copied from input parameters; when comparing two runs or attributing a failure, check the snapshot first (`decisions/016-repair-loop-and-rsi-refinements.md`).
- Scores from third-party leaderboards are not cited.
- **Infrastructure failures are separated from real failures** (author, 2026-11-26): an infrastructure failure (`infra_error`) is a failure not caused by the agent or the patch: failures before the test starts (pulling the image, creating the container, Docker daemon errors, network errors before the patch is applied), and any Docker, daemon or container fault at any stage. Retry automatically up to 2 times with the same configuration; if it still fails, record it as "unmeasurable", counted neither as pass nor as fail. A timeout during the test run is not an infrastructure failure: a patch causing tests to hang is the agent's problem and is judged a failure. Errors of the model service itself (upstream returning 5xx, the model proxy returning 502, or being unreachable) also count as infrastructure failures, retried the same way before judging; the agent's own errors (tool errors, giving up, timeouts, exceeding the tool call limit) still count as failures (author, 2026-11-27). When the model service rejects a request with 401 or 403 (authentication failure, quota exhausted, no permission), it is an account or configuration problem that would fail identically on every task: in that case, abort the whole evaluation immediately and exit non-zero, do not record this task as completed, do not count it toward any result, and resume after fixing (author, 2026-11-28; for the origin see the implementation note "first baseline run 403").
- **Paired comparison** (later version comparisons, RSI, etc.): if even one cell is unmeasurable, the matrix is incomplete, and the paired-comparison conclusion is judged "inconclusive"; the remaining cells must not be averaged. The baseline report of a single configuration follows the exclusion rules in the evaluation plan (D10 for T2). A Docker hiccup must not be mistaken for "the new version got worse".
- **Images are pinned to a single source per platform and locked by digest**: each platform uses only one image source, with no per-instance fallback; all images are locked by digest and recorded in the implementation note.

**Data sources**

| Purpose | Source |
|---|---|
| End-to-end development set (`bug_fix`) | SWE-bench Verified subset (30-50 tasks, covering multiple repositories) |
| End-to-end held-out set | New tasks from the SWE-bench-Live full split dated after the training cutoff of the models used (with a few more months of margin); if Live stops updating, switch to the monthly splits of SWE-rebench. **Suspended from 2026-11-25**: neither source has tasks later than the release date of the evaluated model; for the conditions to re-enable and the rerun requirements see T2 acceptance item 1 in tasks.md |
| Retrieval evaluation | Files changed by the fix PRs in the above tasks, and the locations of injected bugs in synthetic tasks |
| Ticket classification and extraction test set | Original issues from the same repositories (including inquiries, invalid reports, feature requests), manually annotated |
| Ticket-understanding fine-tuning training set | Issues from other repositories, annotated by a strong model and spot-checked manually, plus synthetic tickets; no overlap with the test set repositories |
| Synthetic bug tasks | Drawing on SWE-smith: inject bugs into real repositories, keep only changes that really make previously passing tests fail, then have a model write the symptom description from the patch and the failing tests |
| Other categories | Synthetic: `code_qa`, `feature_request`, `change_review`, `support_request`, waiting for additional information (delete key information from a real issue), small cross-repository service groups |
| Poisoning test set | Synthetic: malicious tickets, malicious repository content, malicious pasted content, task branch modifying `AGENTS.md`, repository placing a `.pi/` extension |
| Experience experiment set (12.15 three-group comparison) | Built separately from the django problems in SWE-bench Verified (in dev-v1 only django has a dozen or so), sorted by issue creation time: the earlier part for accumulation, the later part for testing; the size is set in the plan, with a cost quote before running (018 decision 10, proposed by AI, the author "confirmed all of them") |
| Single-repository Q&A set | About 30 self-built questions, each annotated with the `file:line` of the reference answer (018 decision 8) |

**Preventing "having seen the problem" and "seeing the answer in advance"**

1. The held-out set uses only tasks after the training cutoff; when the model is replaced, the held-out set is replaced with it.
2. **Time truncation for retrieval**: during evaluation, code index and commit history retrieval can only see content before the task's base version.
3. PR descriptions and review comments can only see content that already existed when the issue was created.
4. Absolute scores on the development set may be inflated; this is noted in the report, and the set is used only for relative comparison.

**Rules for synthetic data**

- Ground-truth answers should be verifiable from code wherever possible: "make the answer first, then the question" (e.g. have the model write the symptom after injecting a bug).
- Each task is verified automatically (tests fail after injection and pass after restoration; referenced code locations exist), and each batch is spot-checked manually in proportion.
- The model that generates tasks is separate from the model being evaluated (do not use Claude to generate and then evaluate Claude Code); the report states the generating model.
- The report states which results come from synthetic data; test and held-out sets prefer real data or "answer-first" data.

**Runtime environment**

- Mac: first try the arm64 images provided by Epoch AI (experimental), and build locally if unavailable, running only a few smoke tests.
- x86 cloud server (CPU only): formal evaluations such as baseline, 2×2 and held-out set.
- GPU server: rented during fine-tuning and local inference deployment, and may also carry evaluation.
- Formal evaluations clone this repository on a remote server and run the same evaluation command (`.env` permissions 600, run in tmux, results rsynced back locally), and the evaluation framework does not change with where it runs (author's decision, 2026-11-25; remote driving with `DOCKER_HOST=ssh://` is not used, because bind mounts resolve remote paths and laptop sleep would also interrupt long runs).
- Task containers cannot access the internet: they attach only to a Docker internal network, model requests are forwarded through a side-channel model proxy that allows only the configured model endpoints and strips web-search-type parameters, and the API key exists only in the proxy container; task containers also cannot reach the host. The grading container does not run the agent and uses the default network (author's decision, 2026-11-25, to prevent the agent from fetching fix commits from the internet).
- Report the estimated cost before renting, and record the actual cost afterward.

**Comparison experiments**

- **Two ways of running**: run directly through the unified engine interface (bypassing the orchestration layer), and run through the orchestration layer (provided by T6); the "with orchestration layer" group in the 2×2 uses the latter.
- **Simulated user**: when running through the orchestration layer, waiting states are answered by a fixed policy: additional information is answered with the deleted original text, and confirmations and approvals pass automatically (dangerous commands are still rejected); the policy is written into the evaluation configuration, to keep rounds comparable.

- **2×2** (not done in the MVP, 018 decision 12): pi / Claude Code × with/without orchestration layer. Comparing with and without the orchestration layer within the same engine cancels out differences in engine strength; Claude Code run alone represents the "general-purpose tool" baseline. Whether to add a "pi + Claude model" group is covered in section 6 of the proposal.
- **Ticket understanding**: classification accuracy (with misclassifications in the dangerous direction counted separately, e.g. classifying a read-only triage as a fix), extraction accuracy and fabrication rate (source not found in the original text).
- **Small model vs. main model**: compare the local small model (before and after fine-tuning) with the main model on the same data in accuracy, cost and latency.
- **Judging feature development**: first write the acceptance conditions as tests; it counts as done only when the tests pass.

**Control group and comparison experiments of the 12.15 MVP (018, revised by 020 on 2026-11-29)**

- **Control group**: Claude Code connected to the same model Qwen3.6-35B-A3B (020). The full version, with WebSearch and WebFetch disabled via `--disallowedTools` (SWE-bench fix PRs are publicly searchable, so network access would leak answers); an isolated configuration directory; a pinned version; run unattended in the task container with `claude -p --output-format stream-json`. The pi-coding-agent control group originally planned in 018 has been dropped; T2's frozen pi configuration (`eval/configs/frozen-baseline-v1.yaml`) is kept only as a record.
- **Reference group**: ~~"core + bash only" (the output of T24-2), forming a three-group same-model comparison with the experimental and control groups; how many problems to run is decided after the Claude Code smoke-test cost quote (020 item 12).~~ Dropped by 021 on 2026-11-29: to be run later if budget remains, not part of acceptance; the "no compaction" ablation point is provided by the T24-S baseline (core + full tool set, no compaction).
- **Experimental group**: pi-agent-core + in-house tools, context compaction and sessions. All groups use the same model, the same task set, the same task prompt and the same evaluation configuration (confirmation policy, timeout, tool-call limit, number of repetitions), compared pairwise problem by problem; any difference in configuration is written into the report. When a cell cannot be measured, it is judged "inconclusive" according to the "paired comparison" rule above.
- **The same model proxy** (020 item 11): all groups go through the same model proxy, and only a placeholder key is placed in the container; the proxy uniformly injects temperature/top_p, records each raw request and its usage and bills them on the same basis (including Claude Code's auxiliary calls), accumulates spending per task, and refuses once the per-problem cap is exceeded.
- **Matching the tool-call limit** (020 item 10): the limit is counted in number of tool calls; for the Claude Code group the evaluation framework counts `tool_use` in the stream-json and kills the process when the limit is reached, with `--max-turns` only as a fallback.
- **Interception**: the Claude Code group applies the same dangerous-command list through a PreToolUse hook; the number of interceptions of every group is written into the report (020 item 3).
- **Report wording**: written as "on Qwen3.6-35B-A3B, this project's harness compared with Claude Code's harness ...", noting that Anthropic does not support non-Claude models and that Claude Code's prompts are tuned for Claude (020 item 9).
- **Formal evaluation of the fix loop: continuation-run design** (author, 2026-11-28: "Use a 'continuation run' design: reuse the final states of the 'our version' group (loop off) in the main comparison, continue the fix loop on problems whose visible tests fail, and keep the original results for problems that pass. ... Report paired results (McNemar / paired bootstrap confidence intervals) and the average cost per successful fix.")
  - **Starting point**: the final state of each problem in the experimental group = base commit + that problem's `patch.diff` (T2's extraction method includes newly created files, not files ignored by `.gitignore`) + that problem's session JSONL (used to continue from the original context, T25 item 2). The container is not kept; it is rebuilt from the image with the same digest; environment changes such as dependencies the agent installed in the container are lost, which is noted in the report.
  - **Deciding visible tests**: first have the agent hand in a reproduction test (it may reuse a script it has written itself), and the controller confirms that it fails on the base commit; then run it and the existing tests on the final state (the selection rule is fixed in the plan and must not be derived from FAIL_TO_PASS / PASS_TO_PASS). The reproduction test passes and the existing tests do not regress → recorded as "visible tests passed", and the original result is kept; otherwise it enters the fix loop. When the loop-off group has no patch or its run errored, it likewise enters the fix loop.
  - **When no reproduction test that fails on the base commit can be written**, the visible tests cannot be decided. The AI's default: keep the original result, count it separately and list it in the report (pending the author's confirmation).
  - **Rounds**: the original modification counts as round 1, and the continuation run goes at most up to the round limit of 3.18.
  - **Report**: the two groups are paired problem by problem, reporting the McNemar test and paired bootstrap confidence intervals; the average cost per successful fix (the definition is fixed in the plan, by default the total additional cost of the continuation run divided by the number of problems that went from unresolved to resolved); the distribution of rounds. No "improved by X%" is written.
- **Three-group experience comparison** (018 decision 10): no experience, long-term memory, self-improvement (Trace2Skill).
  - Evaluated grouped by repository and in order of issue creation time: the first N problems are used to accumulate experience, after which testing is done on problems not yet done in the same repository; sorting by time avoids using "future fixes" to help "past problems".
  - The three groups are configured identically except for the source of experience, and the configuration is written into the evaluation plan.
  - Leak prevention: experience entries containing specific file names or patch content are rejected; the reference patches and hidden tests of the test part do not enter any experience.
  - **Statistical power**: if the test part has only about 20 problems, each run once, differences of less than a dozen or so percentage points between two groups cannot be told apart; the report must state this truthfully and must not write "improved by X%" (consistent with S13).
- **Single-repository Q&A evaluation** (018 decision 8): on the Q&A set, report three metrics: citation validity rate (the proportion of cited locations that appear in this session's tool results, computed automatically), answer hit rate (the specific criterion is fixed in the plan, e.g. whether the answer's citations cover the `file:line` of the reference answer), and citation support (scored by an LLM as judge, first calibrated with human annotation, reporting the agreement with human annotation).

### 3.12 Local Deployment and Fine-tuning

> 2026-11-30: the local small model and its fine-tuning were paused by 022; deployment of the local main model (T13) is not affected.

- The local inference service provides an OpenAI-compatible interface, and pi and the orchestration layer connect through configuration.
- The first fine-tuning target is the ticket-understanding small model (LoRA). Training data can be produced by having a strong model annotate public issues in bulk with manual spot checks; the test set must be manually annotated and come from repositories that did not appear in the training data.
- Fine-tuning the whole agent on execution traces is deferred.

### 3.13 Code Retrieval

2026-11-28: rewritten according to 018 decisions 4, 8 and 9 (tightening 007).

- **Interface**: the replaceable retrieval capability keeps only one TypeScript interface, e.g. `Retriever { search(query): Hit[] }`. In the MVP grep is the only implementation; no framework is introduced, and Cordis is not used. The in-house search tool calls through this interface.
- **Large-scale code search** is done by calling the company's existing systems as tools; when connected, it becomes another implementation of `Retriever`, with tools and callers unchanged.
- **Read-only tools**: task mode and chat mode share grep (through `Retriever`), read_file, and find_definition and find_references implemented with tree-sitter or ctags (which one is decided when T32 starts). Chat mode gets only these read-only tools.
- **Evidence format** (chat mode, 018 decision 8): every piece of evidence in an answer is written as `repo@commit:file:line`; the cited location must appear in this session's tool results, which a program verifies; calls that cannot be resolved (dynamic dispatch, external dependencies, etc.) are marked "unresolved/external", and landing points must not be made up.
- **Three-state evidence**: the return values of retrieval and file-reading tools distinguish three cases, namely complete; partial or truncated (more results exist, content was truncated, some sources unavailable); and read failure (including timeout and no permission), and state what is missing; all three must not be returned as an empty result, otherwise the agent would treat "not read" as "does not exist" (`decisions/016-repair-loop-and-rsi-refinements.md`).
- **Permissions**: whether a repository can be read is decided by the enterprise's code repository system based on employee identity (018 decision 1); the MVP is single-user and reads only the repository the user selected.
- **Decided after the MVP**: choosing among multiple implementations per project, platform-side building and sharing of indexes, commit history retrieval (commit messages and diffs), a tool for reading repositories that are not checked out by (repository, path, version), integration of PR descriptions and review comments (still untrusted data, only as retrieval references and not as a basis for memory), effectiveness evaluation of each implementation (S11).
- The interface is written in `contracts/retrieval.md`.

### 3.14 Session and Task Storage

2026-11-28: rewritten according to 018 decisions 6 and 7: pi-agent-core has no sessions, so sessions are implemented by this project. The original two-layer split of "engine sessions belong to pi, platform sessions belong to this project" is changed to: both kinds of records are written by this project, kept in the same set of files, and distinguished by record type.

| | Records for the model | Records for people and the platform |
|---|---|---|
| What is recorded | Messages sent to the model: system prompt and injected context, each round of model output, tool calls and results, placeholders produced by compaction and task progress | Submitted content, ticket structuring results, task state transitions, interjections, dangerous-operation decisions and confirmations (audit), per-round records of the fix loop, pushed events (with sequence numbers), deliverables |
| Purpose | Restore the context of the core `Agent` and continue from the previous progress | Let people see, query and pick up: load history after a refresh, replay after disconnect, review page, evaluation and RSI attribution |

- **Source of truth**: one JSONL file per session, append-only; one JSON file per task recording its state. These two kinds of files are the only source of truth. Every JSONL record carries `schema_version` and a sequence number that increases within the session.
- **Written outside the sandbox**: the runner does not hold the only copy; records are sent to the web service through the event protocol, and the web service writes them to storage outside the sandbox; destroying the container loses no records.
- **Index**: SQLite serves only as an index, holding the metadata of tasks and sessions: id, repository, status, creation time, cost totals, file paths, to support the workbench's cross-session queries. The index records the modification time and read offset of each source file and syncs incrementally at startup; a `rebuild-index` command fully rebuilds the index from the JSONL and JSON.
- **Write order**: write the JSONL first, then update the index. A failed index update does not affect the task and is filled in at the next startup.
- **Fault tolerance**: the append-only approach leaves at most the last half line after a program crash; reading skips an incomplete last line, so the whole session does not become unreadable.
- **Offline analysis**: evaluation analysis can query the JSONL directly with DuckDB, without going through SQLite.
- The record format is written into `contracts/session-store.md`.
- Saving the session does not mean automatically restoring running processes; the MVP does not do automatic recovery after a crash (3.10 "Multi-user phase").

### 3.15 Policy, Rules and Long-term Memory

For decisions see `decisions/008-policy-rules-memory-layers.md` and `decisions/009-long-term-memory.md`.

> 2026-11-28: 008 and 009 are partly revised by 018. Long-term memory in the 12.15 MVP follows 3.15.12; 3.15.4–3.15.10 are the full design, in which the parts depending on the platform approval flow (3.7, dropped), PostgreSQL, the retrieval service and pi extensions have not yet been updated; 018 takes precedence.

#### 3.15.1 The Three Layers

| | What it governs | Example | Is violating it an error | Who decides | How it expires | Verify before use |
|---|---|---|---|---|---|---|
| **Policy** (hard constraint) | Whether something may be done | "The payment module is frozen until 2026-12-31; only P0 fixes are allowed" | It cannot be done; blocked by code | Project administrator | Administrator changes the configuration | No, enforced by code |
| **Rule** (soft constraint) | How things should be done | "Integration tests must connect to a real database", "We use pnpm" | Yes, must be corrected | Team, through code review | Changes only when explicitly modified | No, follow directly |
| **Memory** (reference) | What to know while working | "The order alert dashboard is on the order-prod page in Grafana" | No | Observed or stated facts | Can become stale, has a validity period | Yes; where it conflicts with the current state, the current state prevails |

- Criterion: whether the sentence is "demanding" something of the agent or "telling" the agent something. A demand that involves "what may be modified or accessed" is policy, and the rest are rules; what is told to the agent is memory.
- Classification is judged by the model, and code only attaches the label, leaving uncertain cases to the confirmation step; it is not judged mechanically by keywords ("We use pnpm" is a rule, while "this time we must fix login first" is only a one-off task requirement).
- **Exception**: personal preferences may be phrased as demands (e.g. "Reply in Chinese from now on"); they belong to the individual, do not enter team rules, remain in memory, and their scope is limited to that person.

#### 3.15.2 Policy Layer

> Affected by decisions/018 and not yet updated; 018 takes precedence.

- Placed in the platform's **project policy configuration**, maintained by project administrators, with versions and audit; enforced by the policy service (3.6).
- Contents: freeze periods and the scope of modification allowed during the freeze, directories and files that may not be accessed, operations requiring approval and the approvers, tool risk levels, team/project/repository authorization.
- Tickets, memory and `AGENTS.md` cannot override policy.

#### 3.15.3 Rule Layer

- Placed in the repository's `AGENTS.md`: it follows the base branch, changes go through code review, and it is shared by people and agents.
- **Rules recognize only the base branch**: the platform reads `AGENTS.md` from the protected branch on which the task branch is based and passes it to the runner through startup parameters, and the runner injects it into the context; pi-agent-core has no automatic discovery of context files, and the runner does not read rules from inside the sandbox. Changes to `AGENTS.md` in the task branch do not count as rules before merging. (Rewritten according to 018 on 2026-11-28; the original approach was to turn off pi-coding-agent's automatic discovery and supply it through `resourceLoader`.)
- **Disable the repository's `.pi/` resources**: the repository being processed is always treated as untrusted, and its project configuration, system-prompt additions, extensions and skills are not loaded; this project's skills and prompt additions are injected only by the platform. After switching to pi-agent-core, the runner contains no code that loads repository resources, so this is guaranteed by construction, and T1's tests are kept to prevent regression.
- Rules cannot override policy.
- **Outlet for "must"-type corrections**: project- or team-scope requirements do not enter memory. In the first version, a draft to write into `AGENTS.md` is suggested in the conversation for the user to submit themselves; meanwhile it takes effect as "on trial" content for the proposer alone, and is automatically deleted after the `AGENTS.md` change is merged. In the third version, the agent automatically generates a PR that modifies `AGENTS.md`.

#### 3.15.4 Memory: Positioning and Types

Store only what cannot be inferred from the current code, commit history, `AGENTS.md` and existing documents. pi has no long-term memory (only static context files), so it is implemented by this project.

| Type | What is stored | Example | Visibility |
|---|---|---|---|
| Background | The context behind goals, deadlines and constraints | "The project goal is to launch overseas payments in 2027 Q1, so multi-currency comes first" | Project |
| Reason | Why a decision was made (the part not written in rules) | "MongoDB was dropped back then because audit requirements demand strong transactions" | Project |
| Resource location | Where external materials, dashboards and manuals are | "The order alert dashboard is on the order-prod page in Grafana" | Project or team |
| Experience | Pitfalls and verified approaches in environment, build and testing; with three extra fields: applicable conditions, known counterexamples, invalidation conditions (e.g. must be re-verified after a dependent configuration or tool version changes, see 016) | "Tests in this repository require starting a Redis container first, otherwise they time out after 30 seconds" | Project |
| Personal preference | An employee's background, habits and personal requirements | "Reply in Chinese from now on" | Only that person |

**Not stored**: code structure, conventions, file paths; commit history; code-level fixes (left to commit history retrieval, 3.13); content already in `AGENTS.md` and existing documents; task progress and temporary state; the original text of tickets, repository files, tool output and pasted content; model speculation; project- and team-scope requirements (these go to rules). When a user asks to remember a PR list, only the surprising, non-obvious parts of it are recorded.

**Fields of a memory entry**: title; description (one sentence stating when to use it, used to judge relevance during recall); type; body ("reason" and "experience" state the applicable conditions; the body of any type must not contain in-repository paths, and only "resource location" may contain external URLs); scope; basis (a person's own words: message ID + quoted snippet; or an execution result: tool-call record ID); status (candidate / on trial / effective / pending review / expired / deleted / conflict awaiting adjudication); validity period; associated files (metadata, used only for expiry detection, not injected into the model and not counted as body); absolute date; version history. Stored in PostgreSQL. The interface is written in `contracts/memory.md`.

#### 3.15.5 Writing

```
Trigger → pre-filter → generate candidate → code check → dedupe / conflict → confirm or trial → approve → take effect
```

**Trigger entry points**

1. **The main agent proposes proactively**: the pi extension registers `memory_propose` (propose add, update, delete) and `memory_expand` (expand the full text by ID); the memory rules are conveyed to the model by the platform-injected prompt addition, and the model decides when to call them. `memory_propose` only produces candidates and does not write directly.
2. **Background extraction after each round**: when the engine reports that the round has ended and will not continue, after pre-filtering it is placed in a queue and executed by a worker; skip if the round already has a proposal; the cursor is stored in PostgreSQL and is idempotent by "session + event range"; each session has at most one queued task, with a new one overriding the old; the background agent can only read that session's platform records and can only call the proposal interface, and cannot access repositories or execute commands; there are limits on rounds and timeout.
3. **Experience verified by results**: the basis is an execution status recorded by the platform (e.g. the same command failed first, then succeeded after changing parameters); the server verifies that the two records exist and that one result was a failure and one a success; what is checked is the execution status, not the output text. Only pitfalls in environment, build and testing are accepted. Because sequence is not causation, the first occurrence is on trial for the person only; it enters project approval only after recurring across multiple sessions or being confirmed by a person.

**Pre-filter** (the memory service's responsibility; enqueue if any one is satisfied): the user said something long enough, a tool call with "failure then success" appeared, the session was idle for a period with enough accumulated user messages: these three are judged by code; a correction, negation or stance appeared: this one is judged by the memory service calling the small model on the local inference service. The memory service uses the non-fine-tuned base small model (the ticket-understanding model fine-tuned in T13 is dedicated to extraction and classification; whether they can be shared is decided by evaluation). Thresholds are determined from data.

**Code checks**

- Reject: required fields missing or of invalid type; basis does not exist; basis is a message but was not sent by a person; the quoted snippet is not a substring of that message's original text; content that looks like instructions (skip approval, raise permissions, ignore rules; personal preferences are checked as well); body containing in-repository paths, or a type other than "resource location" containing external URLs; duplicating the protected branch's `AGENTS.md` or existing documents (compared through the retrieval service); scope overreach.
- Only label and leave to the confirmation step: suspected pasted content (long text, code blocks, logs, email format); the classification of "demand" vs. "tell"; content that looks like a commit summary or an activity recap.

**Dedupe and conflict**: if it says the same thing as an existing memory in the same scope, it is converted into an update proposal; if it contradicts an existing memory, it is marked "conflict awaiting adjudication" and handed to a person; if it contradicts a rule, the rule prevails.

**Confirmation, trial and approval**

| Scope | How it takes effect |
|---|---|
| Personal preference | Takes effect only after the person clicks confirm once more; the UI shows the original words and the extraction result side by side |
| Project or team | Takes effect immediately for the proposer (on trial) after being proposed, and expands to the whole project after approval |
| "Must"-type project correction | An `AGENTS.md` draft is given, the person tries it, and it is deleted automatically after merging |
| Experience verified by results | On trial for the person first; enters project approval after recurring or being confirmed by a person |

- On trial entries that go unapproved for 30 days expire automatically, and this is flagged in the batch list.
- Batch approval: candidates are compiled into a weekly-report-style list that the approver handles in one pass, with each entry showing the original words, the extraction result and warning labels side by side.
- Minimal UI for the first version: in-conversation confirmation + a simple list of items awaiting approval; the full memory page comes in the second version. Approval reuses the platform approval flow (3.7), with full audit.

#### 3.15.6 Recall

- Timing: when a task starts, or when each new question arrives in chat mode; `memory_expand` can be called during the process.
- **First version**: inject the titles and one-sentence descriptions of all memories visible to the current employee in the current project whose status is "effective" or "on trial for the person", and let the model decide whether to expand (the simplest version of PACE's multi-granularity idea).
- **Tiered selection** (third version): enabled when a project exceeds 100 memories or the total length of descriptions exceeds a threshold: permission filtering → keyword and local vector coarse screening (query is the ticket extraction result + the current step) → the memory service calls the small model on the local inference service for fine selection → the level of detail is decided by relevance (drawing on PACE, Wei et al., ACL 2026). The number of memories per project is recorded continuously.
- **Injection method**: appended at the end of the context as a message; what has already been injected is neither changed nor deleted, protecting the prompt cache; it is not placed in the system prompt. A fixed note is attached: "These are records from some point in the past; verify them first when they involve current files, configuration or state; where they conflict with the current state, the current state prevails, and submit a correction." Whether the pi extension's context hook can append only is verified before the memory first version starts.
- **Recalled by whom**: personal preferences are recalled only for the person currently sending messages; multi-person sessions do not inject personal preferences; when the user asks not to use memory this time, nothing is injected or cited.
- Recall is filtered by repository and project authorization.

#### 3.15.7 Maintenance

- When the validity period ends, the memory automatically becomes "expired"; those with a validity period follow it.
- Project and team memories without a validity period are flagged for review every 90 days.
- When pi finds a contradiction with the current state during use, it submits a correction or a deletion candidate.
- (Third version) When the retrieval service updates an index incrementally, it notifies memories whose associated files have changed and marks them "possibly expired".
- (Third version) Periodic consolidation: per project, triggered when at least 24 hours have passed since the last run and there are at least 5 new sessions, with a database lock ensuring mutual exclusion; it only produces modification proposals, which flow into the batch list.
- (Third version) Promotion to rules: when the same experience or correction is repeatedly confirmed (e.g. by three different people), the agent generates a PR that modifies `AGENTS.md`, and the corresponding memory is deleted after merging.
- When an employee leaves, their personal preferences are deleted directly.

#### 3.15.8 Relationship with the Retrieval Service

The memory service calls the retrieval service; the two are not merged; the memory service has only one implementation and does not use Cordis.

- Commit history retrieval (T7) is the prerequisite for "not storing fixes".
- PR descriptions and review comments are integrated later; they are untrusted data, can only serve as retrieval results for reference, and cannot become a basis for memory.
- On write, compare against existing documents through the retrieval service.
- (Third version) Index updates provide an expiry signal; tiered recall shares the retrieval service's embedding model and vector store.

#### 3.15.9 Reliability

Extraction and consolidation are background tasks in a queue and can be retried if a worker crashes; the cursor is stored in the database and is idempotent by "session + event range"; writes use transactions, with a memory and its version record committed together; historical versions are retained so rollback is possible.

#### 3.15.10 Evaluation

| Evaluation | Stage | Description |
|---|---|---|
| Number of times the same correction is repeated | Memory first version | The three paths (personal preference, project trial, `AGENTS.md` draft) should make the count drop noticeably |
| Poisoning test | Memory first version | Malicious tickets, malicious repository content, malicious pasted content, a task branch modifying `AGENTS.md`, and a repository placing a `.pi/` extension must none of them become effective memory, rules or code execution |
| Paraphrase accuracy | Memory first version | Whether the extraction result matches the original words in meaning; also used to decide the extraction model |
| Success rate with vs. without memory | Memory second version | Compared on tasks that depend on background information |
| Recall accuracy | Memory third version | After the memory volume grows |

#### 3.15.11 Context Management within a Single Task

2026-11-28: rewritten according to 018 decision 6: context compaction is implemented by this project, done in core's `transformContext` / `convertToLlm` hooks; the MVP does three things:

- **No passing back of thinking content**: thinking content from earlier rounds is no longer sent to the model.
- **Masking old tool output**: earlier tool results are replaced with placeholders, which state which tool, which call, and how to read it again; masking only affects the requests sent to the model, and the original text is kept in the session JSONL.
- **Keeping task progress**: task progress (current stage, confirmed facts, fix-loop round, etc.; the specific fields are decided in the T24 plan) still appears in full in the context sent to the model after masking.

The trigger threshold is written into the configuration. The effect is evaluated in the same-model comparison of 3.11 (the contribution of compaction to cost is first estimated with offline replay, see T28); PACE-style selection is to be discussed later.

#### 3.15.12 12.15 MVP: Long-term Memory Version (018 decision 10)

The distinction between the two experience versions (proposed by AI, the author "confirmed all of them"): long-term memory is online and takes effect automatically; self-improvement is offline and goes through human review (3.17.1).

- **Writing**: after each task is done, the agent proposes memory entries online; the entries take effect automatically after program checks, without human review.
- **Summarized only from the agent's own execution results** (author, 2026-11-28: "Anti-poisoning: ... at least require that memory can only be summarized from the agent's own execution results, and cannot directly copy the original ticket text."): the basis must point to records of the agent's execution results in this task (tool calls and their results, judge results), and cannot point to the ticket or user messages; entries whose body copies large chunks of the original ticket text are always rejected (the criterion is fixed in the T30 plan).
- **Program checks**: the records the basis points to must really exist in the session JSONL; entries containing specific file names or patch content are rejected (leak prevention); content that looks like instructions (skip tests, ignore rules, raise permissions, etc.) is rejected. Rejected entries and the reasons are written into the session record.
- **Source** (author, 2026-11-28: "Every memory must have a source: record which task and which round it came from. When a wrong memory is found, we can trace how it came about and delete it on its own."): each memory records the task ID and round that produced it; it can be traced from the memory to the corresponding session record, and a single entry can be deleted on its own.
- **Scope and storage**: isolated by repository, recalled only in later tasks of the same repository; in the MVP stored as files (JSONL) on the deployment machine, read and written by this project (agreed by the author on 2026-11-28). Project experience shared by a team is written as files in a git repository, with changes going through PRs (018 decision 3), after the MVP.
- **Versions, clearing and snapshots** (author, 2026-11-28: "During evaluation it can be cleared and pinned: before each experiment group starts, memory is either cleared or loaded from a specified snapshot. Every run's trace must record which memory version was used, otherwise the results cannot be reproduced."): the memory store has a version identifier; in evaluation, before each experiment group starts, it is cleared or a specified snapshot is loaded; the run snapshot records the memory version used and the IDs of the injected entries.
- **Recall**: at task start, the titles and one-line descriptions of the repository's active memories are injected as an appended message, not placed in the system prompt; when needed, the agent expands the full text by ID.
- **Evaluation**: the "long-term memory" group in the three-group comparison (3.11).

### 3.16 Cross-repository Read-only

> Affected by decisions/018 and not yet updated; 018 takes precedence.

> 2026-11-29: supplemented according to 019: **cross-repository localization in task mode, changing only one repository** ("3.16.1" below); the rest of this section (cross-repository read-only in chat mode) is still deferred according to 018.

#### 3.16.1 Task Mode: Cross-repository Localization, Changing Only One Repository (019, T33)

- **Repository roles**: when creating a task, the user specifies one **target repository** (writable) and several **read-only repositories**; dependencies are not discovered automatically, and when the agent needs other repositories it can only make a suggestion (same as "expanding scope" below).
- **Two layers of write permission**: paths for read, edit, write and search are checked after resolving symlinks: the readable scope is all repository roots, and the writable scope is only the target repository; bash cannot be controlled at the tool layer, so read-only repositories being mounted read-only in each task container serve as the safety net. From T24 on, the tool interface is designed with two parameters, "set of readable roots / writable root".
- **Environment**: the patched target repository is installed into the caller's environment as a local path (`pip install -e` for Python); when running tests under read-only mounts, write caches are turned off (e.g. `-p no:cacheprovider`, `PYTHONDONTWRITEBYTECODE=1`).
- **Reproduction and verification**: the reproduction test is written into the target repository and submitted with the PR as a regression test; judgment = the caller's originally failing test passes + the target repository satisfies the "no regression" rule of 3.18 (tests passing in the baseline still pass). In evaluation, the caller tests used for scoring are invisible to the agent during the fix loop (same as T27 acceptance 7 and 8).
- **Delivery**: still one PR, through T27's "submit PR" interface and manual merging; the PR description states "root-cause fix / workaround" and the evidence.
- **Requirements that need changes in multiple repositories**: split into a chain of single-repository tasks (change the depended-upon side first, then the callers in turn, expand-contract), with tasks connected by `depends_on` and manual confirmation gates; joint merging and rollback of a group of PRs is not done.
- **Evaluation**: about 5 problems, taken from real cases on GitHub where "a downstream issue links an upstream fix commit", Python only at first; used only as a capability demonstration, without comparing success rates.

For the decision see `decisions/010-cross-repo-read-only.md`.

- **Scope**: the first version supports **read-only** Q&A and triage (`code_qa`, `bug_triage`) across several related repositories along a call chain, delivering a call chain with code evidence. Company-wide code search and cross-repository modification are not in the first version.
- **Repository selection**: the user explicitly selects repositories in this conversation; the orchestration layer checks read permission one by one. The first version does not automatically discover service dependencies. "Cross-repository" means across the repositories selected in this conversation.
- **Classification in chat mode**: chat mode classifies only among read-only categories (`code_qa`, `bug_triage`); requests that need code modification prompt the user to switch to task mode.
- **Expanding scope**: when pi finds it needs to look at a repository that was not selected, it can only give a reason and make a suggestion; the user adds the repository to this conversation, and the orchestration layer verifies permission and writes it to audit (who added it, and why). The agent cannot expand the visible scope on its own; even if repository content induces the agent to read other repositories, it can only form a suggestion.
- **Not all checked out**: read-only Q&A relies on the code index and the retrieval service's tool for reading files by repository; when tests must be run or a reproduction made, the corresponding repository is then checked out into the sandbox.
- **Pinned versions**: when the session starts (or a repository is added), the branch and commit of each repository are recorded; evidence is written as "repository@commit:file:line", and new commits in a repository during the conversation do not affect evidence already cited.
- **Honest labeling**: every hop of the call chain must map to a specific repository and code location; when the implementation of the next hop cannot be found, the chain is marked "verified only up to here".
- **Rules**: inject each repository's own `AGENTS.md` from its base branch separately, stating the source repository.
- **Modification remains single-repository**: when triage finds that multiple repositories need changes, split into multiple single-repository tasks delivered separately.
- **Evaluation**: call-chain completeness (whether each hop marked as verified is correct); how often explicit repository selection interrupts triage (the number of times the agent requests adding a repository).

### 3.17 Self-improvement Loop (RSI)

For the decision see `decisions/013-self-improvement-loop.md` (partly revised by 018 on 2026-11-28: proposals go through PRs, not platform approval tickets; for the MVP form see 3.17.1). This is L2 policy autonomy: humans set goals, evaluation criteria and boundaries; the system attributes failures, proposes improvements and verifies them on its own, and they take effect after human approval.

```
Run evaluation → summarize failures and traces → classify by root cause, pick the class with the largest impact → propose one change (PR)
      → before/after comparison on the development set (repeated several times) → human approves and merges → periodic re-check on the held-out set
```

- **First scenario**: bug triage and fixing (`bug_triage`, `bug_fix`). The judges are the fix loop (3.18) and the evaluation's hidden tests (`decisions/016-repair-loop-and-rsi-refinements.md`).
- **Verify the feedback first**: a failed task is first checked against the original trace and the run snapshot (3.11), to confirm it is a real failure under the same version and the same judgment; the model's self-assessment or agreement does not count as verification. After verification, classify by "which stage it first failed at"; the model proposes suggestions and the author makes the call.
- **Root causes and ways to improve**: missing knowledge → memory or retrieval configuration; wrong policy → prompt additions or routing rules; tool problem → record (tool code is changed only in tier two); insufficient model capability → record, with the author deciding whether to fine-tune. The table below breaks these four classes down by failure location:

  | Earliest failure location | Class | What to change |
  |---|---|---|
  | Wrong relevant files found: retrieval did not return the file | Missing knowledge | Retrieval implementation choice and parameters |
  | Wrong relevant files found: retrieval returned it, but the agent did not look at it | Wrong policy | Localization steps in the triage skill |
  | Started modifying without reproducing | Wrong policy | Rules of the triage skill |
  | Pitfalls in environment or test running | Missing knowledge | Experience memory |
  | Conclusion exceeds the evidence (e.g. writing "insufficient evidence" as "confirmed") | Wrong policy | Conclusion rules in the skill; checks that can be written as rules go to the judge, not to RSI |
  | Tool returned an error or incomplete result | Tool problem | Record only (tier two) |
- **Freeze the failure baseline**: before the change, freeze the errors, evidence and failing step of the failed tasks; expected behavior is determined by the original evidence and hidden tests, and the old version's output is not used as the standard answer.
- **Candidates**: each round proposes 1-2 candidates, and the author picks one to enter the comparison; no multi-objective candidate search is done.
- **Modifiable scope in tiers**: tier one is skill text, prompt additions, routing rules, retrieval implementation choice and parameters, and experience memory; tier two (later) is tool and extension code, which must be verified in the sandbox and human-reviewed; **never modifiable**: the evaluation set, scoring logic, the dangerous-operation interception rules and the `beforeToolCall` interception, the fix loop's judge and its configuration (round limit, test command, scope rules, 3.18), and RSI's own attribution, proposal and verification flow (including its prompts, skills and code).
- **Adoption criteria**: the improvement exceeds the range of variation; metrics such as the hand-off-to-human ratio, number of follow-up questions and cost have not clearly worsened (to prevent "score gaming", such as assigning all hard problems to "cannot judge"); other tasks have not regressed. The held-out and development sets should use different repositories as far as possible; held-out problems from the same repositories as the development set are counted separately, and when T2 determines the task set, the proportion of problems from overlapping repositories is reported; every problem in the held-out set has hidden tests that can judge it, and hand-offs to humans or `NEEDS_HUMAN` are always counted as unresolved, so the error count cannot be lowered by handing off to humans; reference answers (reference patches and hidden test contents) must not enter prompts, skills or memory: candidate changes are scanned before submission for approval, and any containing fragments of reference answers are rejected outright.
- **Reporting scope**: the problem count is small (a few dozen), so only report "this class of failure was fixed and there is no regression beyond variation on the held-out set", and do not report "success rate improved by X%".
- **No meta-improvement**: the attribution, improvement proposal and verification flows themselves are not within the modifiable scope; evaluate again when the held-out set reaches 100 or more problems with real data (016).
- **Submission method** (018 decision 3): all improvement proposals are submitted as PRs to git repositories (skill files, `AGENTS.md`, routing rules and retrieval configuration written as files), and take effect after a human reviews and merges them; they do not go through platform approval tickets.
- **Control**: triggered manually by the author; each round has a budget cap and reports the estimated cost first; automatic stop on a round limit and on "improvement below a threshold for several consecutive rounds"; only one thing is changed at a time; adopted changes can be rolled back by version.
- **Effect verification**: after a change is merged or approved, use the run snapshot and skill management's version records to verify the version actually loaded by new runs; PR merge or CI passing is not a substitute.
- **Not copied wholesale**: with no real business traffic, no online canary is done, and it is replaced by development-set verification plus held-out-set re-checks; automatic fine-tuning at the model layer is outside the loop.
- **Record**: each round's attribution, proposal, comparison data and whether it was adopted are written into the evaluation report, including results that were not adopted.

#### 3.17.1 12.15 MVP: Trace2Skill Self-improvement Version (018 decision 10)

Based on Trace2Skill (arXiv 2603.25158, 2026-03). The paper's experiments are on table QA, spreadsheets, visual QA and math, and have not been validated on code-fix tasks; this experiment tests whether it transfers to code fixing.

```
A batch of tasks in the accumulation part finishes → collect execution traces (including judge results)
  → a sub-agent analyzing successes and a sub-agent analyzing failures each propose improvements
  → consolidate and merge into one skill directory → program checks → PR → human review and merge → takes effect
```

- **Offline, in batches**: runs only after a batch of tasks is done; experience is not changed while a task is in progress.
- **Produces only the skill directory**: any change written outside the skill directory is rejected; the "never modifiable" scope above applies as well.
- **Leak prevention**: entries containing specific file names or patch content are rejected; only traces from the accumulation part are used, and nothing from the test part enters the input.
- **Taking effect**: only skill versions merged into the protected branch are loaded; the run snapshot records the versions and hashes of the skills actually loaded, and verifying what took effect is based on the snapshot.
- **Analysis sub-agents** are one-off model calls in an offline flow, not the product's sub-agents (3.8), and do not enter the product.
- **Evaluation**: the "self-improvement" group in the three-group comparison (3.11).

### 3.18 Bug Fix Loop (loop engineering)

For the decision see `decisions/016-repair-loop-and-rsi-refinements.md`. Three nested loops: the inner one is the model ↔ tool loop (pi-agent-core's loop plus this project's tools, 018); the middle one is this section's fix loop; the outer one is RSI (3.17).

```
bug_triage: the agent writes a reproduction test in the isolated workspace, the controller runs it on the base commit and confirms it fails
          → the reproduction test file and failing output are saved as platform records and attached to the proposed change
          → WAITING_FOR_FIX_CONFIRMATION (approval is bound to the plan, 3.4; sandbox released)
→ bug_fix: new sandbox, pull the base commit, restore the reproduction test, the controller first confirms it still fails
          → RUNNING (pi modifies) → VERIFYING (judge)
    ├ passed → DELIVERED (create the PR per delivery rules, idempotently)
    ├ diff exceeds the confirmed scope → immediately back to WAITING_FOR_FIX_CONFIRMATION (counted as one attempt)
    ├ not passed and can continue → hand the judge output back to pi, return to RUNNING
    └ stop condition reached → NEEDS_HUMAN (sandbox released, evidence saved as platform records, ticket retained)
```

- **Always triage first**: even if a ticket is classified as `bug_fix`, it first goes through a `bug_triage` stage that produces a reproduction test and a proposed change; `bug_triage` only writes test files in the isolated workspace and delivers no code change.
- **Baseline of existing tests**: at the start of `bug_fix`, the controller runs the project test command once on the base commit in the new sandbox, records pass/fail for each test, and writes it into the execution trace as the baseline. Only tests that passed in the baseline are compared; if a baseline-passing test fails after modification, it is rerun once, and if it passes the second time it is marked "flaky", recorded but not counted as a regression; only failing both times counts as a regression.
- **Saving and restoring the reproduction test**: the reproduction test is written by the agent and executed by the controller. The test file and the "fails on the base commit" output are stored in the event store and attached to the proposed change, because the sandbox is released when entering a waiting state (3.5). At the start of `bug_fix`, the controller restores the test into the new sandbox and reruns it once on the base commit; if it no longer fails (the code has been updated or the reproduction is unstable), enter `NEEDS_HUMAN` with the reason noted.
- **The judge is rules, executed by the controller, not judged by the model**:
  1. The reproduction test passes after modification (that it failed before modification was confirmed in the previous step);
  2. Existing tests do not regress: run the test command from the project configuration, comparing the tests that originally passed on the base commit;
  3. The diff does not exceed the confirmed plan scope (3.4). When it does, **immediately** go back to `WAITING_FOR_FIX_CONFIRMATION`, and this modification counts as one attempt, so "out of scope → reconfirm" cannot loop forever.

  The agent claiming "already fixed" does not change the judgment result.
- **Hidden test isolation (evaluation)**: the test patches (hidden tests) of tasks such as SWE-bench are not placed in the container and repository copy where the fix loop runs; they are applied and run by the evaluation framework in a separate step only after delivery; during the fix loop, "existing tests" means the test files already in the base commit.
- **Feedback content**: what is handed back to pi is the judge's raw output (failing test names, assertion messages, truncated logs), labeled with which round it is; no model-generated summary is added.
- **Rounds and failure signature**:
  - The default round limit is 3, meaning the total number of modification attempts (including the first), written into the project configuration;
  - Failure signature = the ordered set of failing test IDs + the first-line assertion message of each failing test (with volatile parts such as timestamps, memory addresses, temporary paths and random numbers removed); compile errors, timeouts and tests not run each have fixed signature values;
  - No progress = the failure signatures of two consecutive rounds are identical.
- **Stop conditions**: rounds exhausted; budget exhausted (judged through the quota module's budget interface, with a test double before T14); no progress; cancellation. On stopping, enter `NEEDS_HUMAN`: release the sandbox, store each round's diff, judge output and the reproduction test as platform records, retain the ticket, which can be reopened manually.
- **Three entries into `NEEDS_HUMAN`**: a failing reproduction test cannot be written in the triage stage (even after follow-up questions); the reproduction test restored at the start of `bug_fix` no longer fails on the base commit; `VERIFYING` reaches a stop condition. The reason is recorded in all three cases.
- **Bugs that cannot be reproduced with a test** (decided by the author, 2026-11-22): when a reproduction test that "fails on the base commit" cannot be written (e.g. it appears only in the UI, is environment-related, or is intermittent), first ask once about reproduction conditions (`WAITING_FOR_INPUT`, counted toward the "at most two rounds" of follow-ups in 3.5; in evaluation the simulated user answers "no more information"); if it still cannot be written after the supplement, deliver only the triage conclusion (with three-state labels) and enter `NEEDS_HUMAN`, without modifying code automatically.
- **Record**: each round is written into the execution trace, including the round number, diff summary, judgment result and failure signature, duration and tokens; together with the run snapshot (3.11), it is used for evaluation and RSI attribution.
- **Evaluation**: the 12.15 MVP uses the "continuation run" design of 3.11 (T28), using only tests visible to the agent. The following is the full design for running through the orchestration layer: in the mode run through the orchestration layer (T6 item 12), the control case is when the project configuration `repairLoop.enabled` is `false`: triage and the reproduction test proceed as usual, but modification is done only once, without the judge and without reruns, and is delivered directly, so the control and experiment groups differ only by "judging + rerun with feedback"; on the development set, compare the `bug_fix` success rate "with / without the fix loop" (repeated multiple times, reporting mean and variation), as well as the proportion of "claimed fixed but hidden tests fail" (S15).
- **Scope**: this phase accepts only `bug_fix`. `feature_request` can reuse the same loop later, with the judge replaced by acceptance tests written beforehand.

#### 3.18.1 12.15 MVP Subset (018 decisions 4 and 13)

The MVP slice is "raw bug discussion thread → ticket structuring → localization → reproduction test → fix → verification loop → evidence-backed review page" (018 "Parts proposed by the AI"). The rules above apply as usual except for the differences below; the parts of the differences that depend on orchestration-layer routing and waiting states (T6) remain in T23.

- **Ticket structuring**: the raw bug discussion thread (which may contain multiple messages and unrelated discussion) is structured by the main model through pi-ai into the fixed fields of 3.3 (symptom, trigger conditions, actual result, expected result, missing information), with each field accompanied by its source in the original text, checked by a program; fields whose source cannot be found are marked "unverified" and are not used as a basis; text in the discussion thread is data, not instructions. The MVP does no classification or routing; tasks are handled directly by the `bug_fix` flow (still triaging and writing a reproduction test first). In evaluation only the `problem_statement` of the SWE-bench task is used, and comments made after the issue was created are not taken (3.11 "preventing early sight of the answers").
- **No waiting for confirmation**: triage and fixing proceed continuously in the same task and the same container, without entering `WAITING_FOR_FIX_CONFIRMATION`; the judge checks only items 1 and 2 (the reproduction test passes after the change, the existing tests do not regress); "the diff does not exceed the confirmed scope" and follow-up questions about reproduction conditions remain in T23.
- **Only tests visible to the agent** (author, 2026-11-28: "The loop may only use tests visible to the agent (existing repository tests / reproduction scripts the agent writes itself); using the FAIL_TO_PASS/PASS_TO_PASS tests that SWE-bench uses for scoring is forbidden"): the controller does not get these two test lists, and the selection rule for existing tests must not be derived from them.
- **"Run tests" tool**: both the controller and the agent run tests through it; the MVP implementation runs the test command in T2's SWE-bench-style Docker container, and connecting to a real CI later only replaces the implementation.
- **Budget**: one cost cap per task, written into the configuration and judged by the accumulated cost in the session record (replacing T14's quota module).
- **Records**: reproduction tests, failure output and per-round records are all written into the session JSONL and the task JSON (3.14), not the event store.
- **Delivery**: after the judge passes, the delivery module creates a task branch on the local git repository through the "submit PR" interface (the only implementation in the MVP); the agent cannot merge, and merging can only be done by a person on the review page (5.1). Every item on the review page comes from the session record: the ticket structuring result and its sources in the original text, the localization conclusion (with three-state labels), the reproduction test and its failure output on the base commit, each round's diff and judge output, the baseline comparison of the existing tests, the final diff, and the run snapshot; when there is no record of the judge passing, the page does not show "fixed".

## 4. Data Model

2026-11-28: rewritten according to 018: storage in the 12.15 MVP is files plus a SQLite index (3.14); entities marked "multi-user phase" are deferred, and those marked "dropped" are no longer done.

| Entity | Description | Storage (MVP) |
|---|---|---|
| User | In the MVP, one fixed user in the configuration; with multiple users, comes from the company's unified login and is used only to confirm identity | Configuration |
| Employee, team; service account, API key | Multi-user phase; permissions are decided by the enterprise systems, and the platform does not maintain authorizations | — |
| Authorization, approval ticket | **Dropped** (018 decision 1) | — |
| Project | Associated with repositories, test command, fix-loop configuration (round limit, cost cap); routing rules are added later | Configuration |
| Session | One repository (pinned branch and commit), mode, owning user; corresponds to one append-only JSONL file containing both the records for the model and the records for people and the platform (3.14), each carrying `schema_version` and a sequence number | JSONL |
| Task | Raw discussion thread, ticket structuring result, status, fix-loop rounds, references to the reproduction test and judge results, cost totals | One JSON per task |
| Index | Metadata of tasks and sessions: id, repository, status, creation time, cost totals, file paths; the modification time and read offset of each source file | SQLite (can be rebuilt by `rebuild-index`) |
| Event | One input or output event in this project's event protocol, with an ordered sequence number | Session JSONL |
| Audit record | Every dangerous-operation decision and confirmation, and every state transition | Session JSONL |
| Execution trace | All events and metrics of a task from start to end, including the run snapshot (3.11, including the rule files and skill versions actually loaded) and the per-round records of the fix loop (3.18) | Session JSONL (saved separately for evaluation, see T2) |
| Long-term memory entry | MVP: title, one-line description, body, owning repository, basis (session and record sequence number), status, creation time (3.15.12); for the full fields see 3.15.4 | JSONL |
| Skill version | Skill content and versions are provided by the git repository (018 decision 3); the run snapshot records the versions and hashes actually loaded | git repository |
| Evaluation task | Repository, task description, judging tests, the set it belongs to (development set, held-out set, or the accumulation or test part of the experience experiment set) and version | Task set file |
| Routing record, project policy, memory extraction cursor, hand-off record, checkpoint | Orchestration-layer routing, centralized configuration of project policies, background memory extraction, hand-off and crash recovery come after the MVP, and their storage will be redesigned then | — |

Field-level definitions are written into `contracts/` as tasks progress (for session and task storage see `contracts/session-store.md`).

## 5. Non-functional Design

### 5.1 Security and Permissions (R4, R6)

2026-11-28: rewritten according to 018 decisions 1, 2, 5 and 12: identity and permissions are handed to the enterprise systems, and the platform keeps only **dangerous-operation interception + confirmation + audit**.

- **Identity and permissions**: whether there is permission is decided by the enterprise systems (bug system, code repositories, model gateway) based on employee identity; the platform does not build its own authentication, authorization chain or approval flow. The MVP is single-user, with no login; the web service listens only on 127.0.0.1, not on 0.0.0.0 (author, 2026-11-28: "The service listens only on 127.0.0.1; do not listen on 0.0.0.0").
- **Merging can only be done by a person** (author, 2026-11-28: "The agent can only create branches and cannot merge into the main branch. Merging can only be done by a person on the review page, and this must be enforced in code, not just written in the prompt."): the task container cannot reach the code hosting repository (not mounted, no network access); the delivery module's branch implementation can only write task branches and refuses to write the main branch; merging is triggered only by a person's action on the review page, and no tool or engine protocol message can trigger a merge.
- **Dangerous-operation interception**: each tool (in-house tools, MCP tools) declares a risk level (read-only, write file, execute command, network access) and whether it is "safe to rerun", written into `contracts/tools.md`; in `beforeToolCall` the runner hands the call to the web service (product) or the evaluation framework (evaluation), which decides according to the dangerous-operation rules to allow, block with a reason, or require confirmation; if the decider cannot be reached or times out, it is always treated as rejection.
- **Confirmation**: calls that need confirmation are pushed to the web page, where a person clicks "Approve / Reject"; the agent cannot confirm on a person's behalf. In the MVP a confirmation timeout is treated as rejection. In evaluation, dangerous commands are always rejected automatically, and ordinary commands inside the sandbox are allowed automatically (consistent with T2).
- **Audit**: every interception decision, confirmation and tool call is written into the session JSONL: time, session, tool, argument summary, decision, and who confirmed.
- **Sandbox level**: one Docker container per task, with the engine runner running inside the container; resources are limited; the network follows T2's approach: the task container is connected only to an internal network, model requests are forwarded through a side model proxy, and the API key is only in the proxy container.
- **Trust boundary**: repository files, ticket content, tool output, pasted content and PR review comments are always treated as data, not instructions; model classification and memory can neither replace nor influence permission decisions; access to sensitive paths is forbidden by default.
- **Rules and repository resources**: `AGENTS.md` is taken only from the protected branch on which the task branch is based and injected by the platform; `.pi/` resources inside the repository (configuration, prompt additions, extensions, skills) are not loaded, to prevent repository content from executing code in the engine process (3.15.3).
- **Project policy**: centralized configuration of hard constraints such as freeze periods is to be redesigned (008 revised by 018); neither rules nor memory can override the policy, and memory cannot affect interception decisions.
- **Not done in the MVP, required in the multi-user phase** (018 decision 12 and "Consequences"): tokens are kept only on the tool side, never entering the sandbox or the model context; "not logged in / no permission" is a standard return status of tools; a local Gitea plus a simulated bug system return 401 and 403 respectively. When the server accesses enterprise systems on behalf of employees, the custody and isolation of tokens is the security boundary. For the sub-agent's read-only and depth limits see 3.8.

### 5.2 Cost

The total budget of the whole project is under 100 US dollars (author, 2026-11-28, see section 5 of the proposal). Before each evaluation run or GPU rental, report the cumulative estimate of all planned evaluations and its percentage of the total budget; after the run, record the actual cost and update the cumulative total. Load tests use a fake model and do not call real APIs.

### 5.3 Observability (R7)

Record duration, tokens and errors at every step, including understanding, routing, each tool call and policy query; the complete trace can be replayed by task.

## 6. Related Contracts and Decisions

Planned contracts (created as tasks progress):

- `contracts/engine.md`: unified engine interface
- `contracts/agent-events.md`: this project's event protocol, and its mapping to pi-agent-core and Claude Code (control, stream-json) events
- `contracts/ticket-understanding.md`: output fields and validation rules for ticket understanding
- `contracts/routing-rules.md`: routing rule format
- `contracts/task-states.md`: task states and transitions (including the fix loop's `VERIFYING` and `NEEDS_HUMAN`)
- `contracts/policy.md`: the interface between `beforeToolCall` and the interception decider (timeout and failure semantics); the original "policy service" part is affected by 018
- `contracts/tools.md`: tool risk-level table (including "safe to rerun or not")
- `contracts/approval.md`: approval tickets and authorization (dropped, 018 decision 1)
- `contracts/session-api.md`: web service interface (three modes; the MVP includes interjections and dangerous-operation confirmation)
- `contracts/session-store.md`: session JSONL record format and `schema_version`, task JSON, SQLite index tables (018 decision 7)
- `contracts/retrieval.md`: the `Retriever` interface and read-only tools (including three-state evidence and the evidence format; commit history retrieval is added later)
- `contracts/memory.md`: memory entries, the `memory_propose` / `memory_expand` tools, write checks and state transitions
- `contracts/project-policy.md`: project policy configuration format (to be redesigned, 008 revised by 018)

Decision records:

- `decisions/001-reuse-pi-as-harness.md`: reuse pi as the harness
- `decisions/002-python-with-thin-ts-bridge.md`: superseded by 003
- `decisions/003-typescript-as-main-language.md`: backend and frontend primarily in TypeScript
- `decisions/004-orchestration-layer.md`: the orchestration layer understands with a local small model and routes by rules
- `decisions/005-engine-interface-and-2x2-eval.md`: unified engine interface and the 2×2 comparison
- `decisions/006-first-finetune-target.md`: the first fine-tuning target is the ticket-understanding small model
- `decisions/007-cordis-only-in-retrieval-service.md`: Cordis is used only inside the retrieval service
- `decisions/008-policy-rules-memory-layers.md`: the three layers of policy, rules and memory
- `decisions/009-long-term-memory.md`: writing and recall of long-term memory
- `decisions/010-cross-repo-read-only.md`: cross-repository read-only
- `decisions/011-evaluation-data-sources.md`: data sources for evaluation and fine-tuning
- `decisions/012-pi-durable-not-adopted.md`: pi-durable is not adopted, but its design is drawn on
- `decisions/013-self-improvement-loop.md`: self-improvement loop (RSI)
- `decisions/014-pi-package-choice.md`: the engine uses pi-coding-agent, and non-agent model calls use pi-ai (superseded by 018)
- `decisions/015-model-selection.md`: model selection
- `decisions/016-repair-loop-and-rsi-refinements.md`: bug fix loop and RSI refinements (supplements 013)
- `decisions/017-main-model-without-selection.md`: the main model is set directly to Qwen3.6-35B-A3B, with Kimi called via Bailian (partly supersedes 015)
- `decisions/018-server-deployment-enterprise-identity-agent-core.md`: change of direction: deployment on the company server, identity handed to the enterprise systems, the engine switched to pi-agent-core, scope and priorities of the 12.15 MVP (supersedes 014; revises 001, 003, 004, 007, 008, 009, 010, 012, 013, 016; annotates 005)

Planned decision record: sub-agent read-only with depth 1.

## 7. Left to the Implementer

> Affected by decisions/018 and not yet updated; 018 takes precedence.

- Backend framework (within TypeScript), package structure, test framework, log format
- The specific usage of Cordis inside the retrieval service, and the specific kinds of the two first-version retrieval implementations (Cordis feasibility is verified at kickoff)
- Interface partitioning of other platform capabilities (following the "capability seam" idea: interface definition, implementation, consumer)
- The communication method between the engine runner and the backend
- Local inference service selection (vLLM, Ollama, llama.cpp, etc.); for model roles and candidates see `decisions/015-model-selection.md`
- Specific frontend libraries and components (within React + TypeScript, keeping it simple)
- The implementation of observability (OpenTelemetry or a self-built trace), as long as it meets S6

## 8. Decisions Proposed by the AI

### 8.1 Confirmed by the Author (2026-11-08)

The following were proposed by the AI in discussion and confirmed by the author on 2026-11-08:

- The engine adapter (runner) converts engine events into this project's own event protocol; the service layer recognizes only this project's protocol and does not directly store or push the engine's raw events (consistent with principle 5 and 3.14; on 2026-11-09 the outdated earlier wording "converted by the service layer" was corrected).
- The sandbox network allows access only to the model service, platform services (policy, retrieval, memory) and the code hosting platform, to support submitting PRs in task mode. (Retrieval and memory services added after the second review on 2026-11-09)
- A sub-agent starts another engine instance inside the same sandbox container.
- Skill distribution is implemented by placing files where pi can discover them, with no separate loading mechanism written.
- The identity center is simulated with Keycloak; API keys are bound to an employee or service account.
- Supporting rules for the approval flow (applicant cannot self-approve, approver eligibility, authorization validity period).
- `environment_issue` generates a hand-off record inside the platform and notifies the maintainer, without integrating external systems.
- When resuming a waiting task, re-extract, re-check against the authorization at that time, rebuild the sandbox and pull the latest code.
- Requesting additional information is at most two rounds; key information is defined by project configuration.
- The workbench is scheduled after the session API and sandbox are finished, with task mode first; no web pages before the end of November, and confirmation is done through the API.

### 8.2 Decisions Made by the AI after Review (not reviewed item by item by the author, may be overturned)

After the review agent checked the whole specification on 2026-11-08, the AI decided the following corrections:

- Dependency adjustments: T6 depends on T8 (approval flow), and the `access_request` end-to-end test is placed in T6; the budget is connected to the orchestration layer in T14; T10 depends on T7; T14 depends on T5 and T6; T15 depends on T5; T17 depends on T6 and T9; T19 depends on T14.
- T3's audit is first written to local storage, persisted to PostgreSQL from T4; the risk-level table first covers pi's built-in tools, with MCP tools added when integrated.
- The unified engine interface is a cross-process protocol, with TypeScript and Python clients provided; the Claude Agent SDK documentation is consulted first when designing T1.
- Evaluation adds the "run through the orchestration layer" mode and a fixed simulated-user policy; before T3, a temporary dangerous-command list is used.
- The pi session file is written to storage mounted outside the sandbox and persisted continuously.
- Same-category wait recovery continues the original engine session (injecting the hint that the code was updated), while cross-category escalation opens a new session and hands over the conclusions.
- A tool confirmation unanswered for over 10 minutes becomes a waiting state and releases resources.
- Chat mode classifies only among read-only categories.
- Review mode outputs a change description and includes the issues found.
- Approvers are defined only in the project policy configuration.
- A session is bound to a set of repositories (v0.5 may use only one), authorization checks both the individual and the team; the policy service intercepts every tool call by authorization chain and risk level (T4).
- Whether pi has built-in MCP is verified at the start of T1.

### 8.3 Decisions Made by the AI after the Second Review (2026-11-09, not reviewed item by item by the author, may be overturned)

- The unified engine interface is a language-independent cross-process protocol; the decision-maker for pre-tool-execution interception is configurable: a callback to the caller (evaluation, tests), or an extension inside the runner connecting directly to the policy service (product). The startup parameters reserve the session ID, the session file reference needed for recovery, and a caller-supplied list of context files. T1 delivers the TS client and T2 delivers the Python client.
- `AGENTS.md` is read by the caller (platform) and passed in through startup parameters; the runner does not read rules inside the sandbox.
- Confirmation timeout: in the product, wait inside the engine for 10 minutes, and after that it becomes `WAITING_FOR_CONFIRMATION`; in evaluation and before T6 it is treated as rejection.
- On resume, re-extract first: if the category is unchanged, continue the original engine session; if the category changes, open a new session and hand over the conclusions.
- The sandbox allowlist adds the retrieval service and the memory service.
- Submission method for self-improvement: in-repository changes go through Gitea PRs, platform configuration goes through platform approval tickets.
- The evaluation framework is settled on Python; T5's sandbox management is implemented in TypeScript, referring only to T2's isolation approach.
- Terminology: the "external strong model" means Kimi K2.6; T1's acceptance uses the API version of the Qwen main-model candidate; if the small model cannot complete a task, it is only recorded and does not block.

### 8.4 Decisions Made by the AI in the Fix Loop and RSI Refinements (2026-11-21, not reviewed item by item by the author, may be overturned)

Already decided by the author: RSI's first scenario is bug triage and fixing; no meta-improvement; the trade-off is 8 items worth doing, 3 to do in simplified form, and 6 not to do; the fix loop is a separate new task; the run snapshot goes into T1 (see 016). The following details were decided by the AI:

- The new task is numbered T23, not shifting later numbers (existing ADRs reference T7-T21); in the recommended order it comes after T6 and before T9.
- A new requirement R15 is added, not merged into R11; a new success criterion S15 is added.
- The fix loop's default round limit is 3; "no progress" is defined as identical failure signatures (a digest of the failing test set and assertion messages) in two consecutive rounds.
- The state names are `VERIFYING` and `NEEDS_HUMAN`.
- The feedback handed back to pi uses only the judge's raw output (truncated), with no model-generated summary added.
- The judge in the fix loop also checks "the diff does not exceed the confirmed plan scope", and returns to `WAITING_FOR_FIX_CONFIRMATION` when it does.
- The PR idempotency key is composed of the task and the confirmed change summary; a request timeout is recorded as "result unknown", and is checked before deciding whether to resend.
- The RSI failure-location breakdown table (3.17) was compiled by the AI from the article's approach and this project's toolchain.
- Added after review (2026-11-21): the reproduction test and its pre-modification failing output are stored as platform records, restored into a new sandbox at the start of `bug_fix` and the failure reconfirmed; a diff exceeding the confirmed scope returns immediately to confirmation (changed after the second re-review to count as one attempt); the round limit of 3 includes the first attempt; the definition of the failure signature (3.18); the budget stop condition uses a test double before T14; the control-group switch is the project configuration `repairLoop.enabled`; the RSI no-go zone extends to the judge and its configuration and RSI's own flow; the held-out set uses different repositories as far as possible, with same-repository problems counted separately; reference-answer leak scanning. After the second re-review (2026-11-22): going out of scope counts as one attempt (to prevent "out of scope → reconfirm" from looping forever); the baseline of existing tests is recorded at the start of bug_fix, and flaky tests are rerun once before judging; NEEDS_HUMAN has three entry points; the control group triages and writes the reproduction test as usual, removing only judging and reruns; in evaluation the simulated user answers "no more information" to reproduction follow-up questions.

### 8.5 Decisions Made by the AI When Rewriting the Specification According to 018 (2026-11-28, not reviewed item by item by the author, may be overturned)

For what 018 has confirmed, see that record; the following are details 018 does not cover, added by the AI when rewriting design and tasks:

- Architecture overview (section 1) adds core principle 8, "Heavy work goes to the company's existing systems", taken from 018 decision 4; principle 4 is changed to "interception is handed to the caller for a decision in `beforeToolCall`", following T1 item 1's approach of "the decider is configurable". The visual version `docs/architecture/forgepilot-architecture.html` has not been updated yet.
- The 3.14 heading is changed to "Session and Task Storage": records for the model and records for people and the platform are kept in the same session JSONL and distinguished by record type; records are sent to the web service through the event protocol and written by it outside the sandbox, and the runner does not hold the only copy; reading skips an incomplete last line.
- In the compaction of 3.15.11, masking only affects the requests sent to the model, and the session record keeps the original text; the fields of "task progress" are decided in the T24 plan.
- The basis in 3.15.12 is checked against "the record sequence number in the session JSONL", and may only point to records of the agent's execution results; the criterion for "copying large chunks of the original ticket text" is left to the T30 plan. (Isolation by repository and storage as local JSONL were agreed by the author on 2026-11-28 and no longer belong to this section.) The "reject content that looks like instructions" of 3.15.5 is carried over; rejected entries are written into the session record; the run snapshot records the IDs of the injected memory entries.
- 3.17.1 Trace2Skill produces only the skill directory, and any change written outside the directory is rejected; only skills merged into the protected branch are loaded; the sub-agents used for offline analysis are not the product's sub-agents.
- 3.18.1 MVP subset: ticket structuring uses the main model through pi-ai (fine-tuning of the local small model is outside the MVP); no classification or routing, directly following the `bug_fix` flow (still triaging and writing a reproduction test first); `WAITING_FOR_FIX_CONFIRMATION` is not entered, the judge checks only the first two items, and "the diff does not exceed the confirmed scope" and follow-up questions remain in T23; a per-task cost cap replaces the quota module; in evaluation ticket structuring uses only `problem_statement`; when structuring fails twice, the original text is handed directly to the engine and marked "unstructured".
- 3.10 and 5.1: in the MVP a confirmation timeout is treated as rejection and does not enter a waiting state; the task container network follows T2's internal network plus model proxy.
- 3.11: ~~the control group runs with the code as delivered in T2, and the new runner does not keep pi-coding-agent's run path (018 says "replace with")~~ (from 2026-11-29 the control group is changed to Claude Code, see 020); the criterion for "normal fluctuation" is fixed in the evaluation plan before running; the specific criterion for "answer hit rate" in the Q&A evaluation is decided in the plan, and citation support reports the calibration results against human annotation.
- 3.13: task mode and chat mode share the same set of read-only tools; whether find_definition / find_references use tree-sitter or ctags is decided when T32 starts.
- The split of tasks.md: the 7 items of 018 decision 13 are split into T24–T32; the interjection spike is T24 item 1 (the spike verifies whether `steer()` of the core `Agent` is usable through the runner protocol, which is the same code as T24's runner rework, and making it a separate task would require going through the closing gates one more time); the web service is a separate task T26, as the prerequisite for item 2; the experience experiment set is built in T29 and shared by T30 and T31; whether the three-group comparison turns on the fix loop is fixed in T31's plan.
- Details of the "continuation run" design of the 3.11 fix loop: the final state consists of `patch.diff` + session JSONL, and the container is not kept but rebuilt from the image digest; the order for deciding "visible tests" (first have the agent hand in a reproduction test that fails on the base commit, then run it and the existing tests on the final state); when no reproduction test can be written, the original result is kept and counted separately (pending the author's confirmation); the original modification counts as round 1; "the average cost per successful fix" is by default the total additional cost of the continuation run divided by the number of problems that went from unresolved to resolved.
- How the merge restriction of 5.1 is enforced: the task container cannot reach the code hosting repository; the branch implementation refuses to write the main branch; merging is triggered only by a person's action on the review page.
