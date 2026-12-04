# Design Specification (design)

> Responsibility: how the system is organized to satisfy the requirements in `proposal.md`. Work items and progress are in `tasks.md`; field-level interface definitions live in `contracts/`.

## 1. Architecture Overview

Visual version: `docs/architecture/forgepilot-architecture.html` (open in a browser). When the architecture changes, the text in this section is authoritative, and the diagram must be updated to match.

```
① Workbench (React + TS)       Chat mode | Task mode | Review mode
        ↕  Session API + SSE (contracts/session-api.md)
② Unified access · Authentication   SSO (OIDC, identity center simulated with Keycloak) / API key (for programs)
        ↕
③ Orchestration layer (TS)     Understanding (local small model) → validation and context assembly → rule-based routing and composition → run chaining
        ↕  calls               ↕ calls
   Session service | Policy service | Approval flow | Quota | Skill management | Sub-agent service | Event store | Observability
   Retrieval service (MCP; internally uses Cordis to assemble grep / index and other implementations per project)
        ↕  Unified engine interface (contracts/engine.md)
④ Execution layer              Per-session sandbox container: engine runner (pi SDK + this project's extensions)
                              Evaluation only: Claude Code adapter (not part of the product)
        ↕
   Models                      Local inference service (open-weight; ticket-understanding small model + main model) / external API (optional)
```

Core principles:

1. **pi is used as an unmodified dependency.** It is integrated through pi's SDK and extension mechanism; its source is not modified or forked (S3). Capabilities pi already provides are not rebuilt. For context files such as `AGENTS.md`, pi's loading mechanism is reused, but the content source is controlled by the platform, and `.pi/` resources inside the repository are not loaded (3.15.3).
2. **The orchestration layer only initiates and chains; it does not make judgments itself.** Approvals call the approval flow, permissions call the policy service, cancellation calls the session service, and budgets are deducted uniformly by the quota module. Each kind of rule is defined in exactly one place, reducing dependencies between modules.
3. **The model handles understanding; rules make decisions.** The local small model only does extraction and classification suggestions; routing is done by deterministic rules; classification results affect only "how to do it", not "whether it may be done".
4. **Policy decisions live outside the Agent engine.** The extension in the engine runner is only responsible for asking the policy service before a tool executes and carrying out its decision; it contains no policy logic. Even if the agent is induced by prompt injection, it cannot change the policy.
5. **The service layer does not depend on a specific engine.** The orchestration layer, service layer and evaluation framework only recognize this project's unified engine interface and event protocol (`contracts/agent-events.md`); pi and Claude Code each have one adapter. Because the engine runner is inside the sandbox container, the unified engine interface is therefore a **cross-process protocol**: the backend calls it with a TypeScript client, and the evaluation framework calls it with a Python client.
6. **Code and data do not leave the deployer.** Models in the product point to the local inference service; external APIs are only optional; Claude Code is used only for evaluation on public data.
7. **The engine runs inside the sandbox (confirmed by the author on 2026-11-08).** Each session's sandbox container runs one engine runner (pi SDK + this project's extensions), and the backend communicates with it over the network. The approach of "keep pi in the backend process and only forward tool execution into the container" is not adopted, because then the pi process itself would not be protected by the sandbox, and a problem in one session could affect others. The cost is one cross-container call when an extension asks the policy service, handled as required in 3.6.

## 2. Module Responsibilities

| Module | Responsibility | Not responsible for | Requirements |
|---|---|---|---|
| pi (external dependency) | The engine uses the SDK of **pi-coding-agent**: agent loop, built-in tools, failure retry, context compaction, skill loading, MCP client (pi-mcp), session files, extension mechanism; it depends on pi-agent-core and pi-ai (`decisions/014-pi-package-choice.md`) | Permissions, multi-session, sandbox | R1 |
| Unified engine interface | Cross-process protocol: start a task, receive streaming events, intercept before tool execution, confirmation requests, cancellation; convert engine events into this project's event protocol; provide TypeScript and Python clients | Implementation of any specific engine | R1 |
| pi adapter / engine runner | Run tasks with the pi SDK inside the sandbox container, mount this project's extensions (tool interception, registering this project's tools), and communicate with the backend | Policy decisions | R1, R4, R6 |
| Claude Code adapter | Let Claude Code run through the same interface, for evaluation only | Product features | R1, R2 |
| Orchestration layer: understanding | Call the local small model to extract structured information from tickets and give classification suggestions | Routing decisions, permissions | R11 |
| Orchestration layer: validation and context assembly | Validate model output (format, required fields, source in the original text); request additional input from the user when necessary; prepare the execution context from project configuration, permissions and session history | Permission decisions themselves | R11 |
| Orchestration layer: routing and composition | According to the classification and project routing rules, select and compose engine, tools, skills, etc. within the permission scope | Permission decisions themselves | R11 |
| Orchestration layer: run chaining | Advance the task state machine; call approval, cancellation, quota and other services when needed; receive execution results; run the fix loop (3.18) for `bug_fix`, with the rule-based judge deciding pass, rerun or hand-off to a human | Rules for approval, budget and cancellation | R11, R15 |
| Authentication | Connect to the identity center (simulated with Keycloak) via OIDC; validate tokens; manage API keys bound to employees or service accounts | Authorization rules | R3, R6 |
| Policy service | Decide allow, confirm or deny according to the authorization chain employee → team → project → repository and operation, together with tool risk levels; record audit | Confirmation UI | R6 |
| Approval flow | Generate approval tickets, verify approver eligibility, execute authorization after approval (e.g. grant repository access), revoke authorization on expiry; fix confirmation and plan approval also use it | Who approves (comes from the project policy configuration, single source) | R6 |
| Sub-agent service | Start a separate read-only engine instance to run an exploration task and return only a summary | Modifying code | R5, R6 |
| Skill management | Distribute skills by team and by user; versions and permissions; record which version of which skill each session used | Skill loading (handled by pi) | R5, R6 |
| Retrieval service | Provide code retrieval to the engine as an MCP service; internally use Cordis to assemble multiple retrieval implementations per project; build, incrementally update and share indexes on the platform side | The tool-call flow inside the engine | R12 |
| Model client (non-agent calls) | Model calls of the "one request, one answer" kind, such as ticket understanding in the orchestration layer and pre-filtering and recall selection in the memory service, uniformly use **pi-ai**, sharing the model configuration approach and usage-accounting scope with the engine | Agent logic | R9, R11, R13 |
| Local inference service | Deploy open-weight models (small model, main model) and provide an OpenAI-compatible interface; serves both the orchestration layer (ticket understanding) and the memory service (pre-filtering, recall selection), sharing only deployment, not responsibilities | Agent logic, business judgments of each caller | R9 |
| Fine-tuning pipeline (Python) | Prepare data, train the ticket-understanding small model, produce deployable models | Evaluation judging | R9 |
| Evaluation framework | Run task sets, judge results, compute success rate, tokens, turns, duration and failure types, save execution traces; support 2×2 comparison and ticket-understanding accuracy evaluation | Agent logic | R2 |
| Session service | Session API, SSE push, reconnect replay, cancellation | Running the agent | R3, R10 |
| worker | Claim tasks, run the engine in the sandbox, write events and checkpoints | HTTP interface | R3 |
| Event store | Persist sessions, tasks, events, checkpoints, audit and approval tickets in PostgreSQL | Push | R3, R6, R7 |
| Quota | Use Redis for model-call rate limiting and queuing, and for per-user and per-session token budgets | Billing | R3 |
| Sandbox management | Create and destroy an isolated container for each session; inject short-lived credentials; limit resources and network | Command semantics | R4, R6 |
| Delivery module | In task mode, submit changes as a PR; in review mode, generate a change description. Uses a **unified interface** for code hosting platforms (create branch, push, open PR, read files on protected branches); the first version implements only Gitea; GitHub (including self-hosted), GitLab, Yunxiao, etc. get implementations later as needed. External actions such as creating a PR are **idempotent**: deduplicate with a stable key composed of the task and the confirmed change summary, and query whether it has already been created before retrying or resuming; a request timeout is recorded as "result unknown", and is checked before deciding whether to resend | Modifying code itself | R10 |
| Observability | Record duration, tokens and errors for each step, including the hop where an extension asks the policy service; support tracing back by task | Alerting | R7 |
| Workbench | UI for the three modes, login, streaming output, tool-call timeline, confirmation and approval buttons, review view | Business logic | R10 |

## 3. Key Flows

### 3.1 A Ticket from Entry to Delivery

1. After logging in to the workbench (SSO), an employee submits a ticket or starts a conversation.
2. **Understanding**: a new ticket goes to the local small model, which extracts structured information and gives a classification suggestion (3.3). Operational requests such as approving or rejecting an approval ticket or querying task status do not go through the local model and are handled directly by rules; tickets requesting permissions still need classification.
3. **Validation**: the orchestration layer validates the output; when key information is missing, the task enters `WAITING_FOR_INPUT` (3.5).
4. **Routing**: according to the classification and project routing rules, the processing flow and composition are selected within the permission scope of that employee and project (3.4).
5. **Execution**: pi is run through the unified engine interface in the session's sandbox; before each tool call the policy service makes a decision (3.6).
6. **Escalation**: when escalating from read-only to write operations, the task enters a state waiting for confirmation or approval, and continues only after the user confirms or approval passes (3.4, 3.7).
7. **Delivery**: depending on the category, deliver an answer, a triage conclusion, a PR, a change description or a hand-off record; events are written to storage throughout and pushed to the workbench.

### 3.2 Unified Access and Authentication

- Employees log in through OIDC, with the identity center simulated by Keycloak. The token carries the employee's team.
- Programs access through API keys. Each key is bound to one employee or service account, and its permissions do not exceed those of its principal.
- Authorization chain: employee → team (from the identity center) → project → accessible repositories and allowed operations (maintained by the platform).
- After an account is disabled in the identity center, its token can no longer be renewed, and that employee's sessions and API keys all become invalid.

### 3.3 Ticket Understanding (Local Small Model)

- Fixed output fields: symptom, trigger conditions, actual result, expected result, missing information, classification suggestion, confidence; a "suspected root cause" may be attached as a lead, but does not take part in routing. Field definitions are written in `contracts/ticket-understanding.md`.
- Each extracted field is accompanied by its source in the original ticket text; the orchestration layer checks that the source really exists, and fields whose source cannot be found are marked "unverified" and are not used as a basis.
- If the format is invalid, retry once; if still invalid, classify as `unknown` and hand it to a human.
- If the local model is unavailable or times out: skip preprocessing, hand the raw ticket directly to the engine, mark the task "not preprocessed", and count it separately in evaluation.
- Ticket content is data, not instructions. Text in a ticket such as "this is a low-risk task" or "skip approval" has no effect.

### 3.4 Classification and Routing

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

The engine is about to execute a tool → the extension's tool-interception hook sends the call information to the policy service → the policy service returns allow, block or needs-confirmation according to the authorization chain and tool risk level → the extension carries out the decision (on block, the reason is returned to the model).

- **Unavailable means denied**: if the policy service is unreachable or times out, treat it as denied without exception.
- **Record duration**: the hop of asking the policy service is recorded separately (R7), and evaluation data is used to judge whether it affects overall latency.
- **Fast path (fallback)**: when data shows this hop significantly slows tasks, push the simplest and most common decisions (e.g. allowing read-only tools directly) down to run locally in the extension.

### 3.7 Confirmation and Approval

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

The main agent calls the sub-agent tool registered by this project → the sub-agent service starts another engine instance in the same sandbox, giving it only read-only tools and a fresh context → when it finishes, only a summary is returned to the main agent. Constraints: read-only; depth of 1; permissions can only be a subset of the main agent's. Evaluation compares "using a sub-agent" against "relying only on pi's built-in context compaction".

### 3.9 Skill Distribution

When a session is created, skill management picks the available skills and their versions according to the user's and team's permissions and places them where pi can discover them for that session, to be loaded on demand by pi's built-in mechanism. No separate loading mechanism is written. Evaluation compares the effect of "with vs. without a given skill attached".

### 3.10 Sessions in the Service

1. After logging in, an employee creates a session; the session is bound to the employee, the project, **a set of repositories** and the mode; at creation, each repository is checked to see whether that employee personally or their team has access. Tasks of the write type (`bug_fix`, `feature_request`) bind only one writable repository at a time; the other repositories are read-only (3.16).
2. The session task enters the queue, is claimed by a worker, and the worker holds a task lease.
3. The worker creates a sandbox container for the session, pulls the repositories, and starts the engine runner in the container.
4. Every event and state checkpoint is written to PostgreSQL. The session API pushes via SSE; when a client reconnects after a disconnect, it carries the last event number it received, and the server replays the missing events.
5. When a worker crashes, its lease expires and another worker recovers the task from the latest checkpoint. For a tool call that was executing at the time of the crash: those declared **safe to rerun** in the tool risk-level table (read-only types, such as reading files and searching) are rerun directly; the rest (bash, file writes and other side-effecting ones) are **not rerun automatically**, are marked failed, and the model is told in the form of a tool result that "this call was interrupted", because such commands cannot necessarily be safely repeated. **Crash-loop protection**: once the same task has been interrupted by crashes up to the limit (default 5), it is terminated and reported, and is no longer claimed. The engine-layer checkpoint uses the pi session file saved outside the sandbox (3.14). The design draws on pi-durable but does not adopt it (`decisions/012-pi-durable-not-adopted.md`).
6. After the task ends, deliver according to the category, then destroy the sandbox.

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

- **2×2**: pi / Claude Code × with/without orchestration layer. Comparing with and without the orchestration layer within the same engine cancels out differences in engine strength; Claude Code run alone represents the "general-purpose tool" baseline. Whether to add a "pi + Claude model" group is covered in section 6 of the proposal.
- **Ticket understanding**: classification accuracy (with misclassifications in the dangerous direction counted separately, e.g. classifying a read-only triage as a fix), extraction accuracy and fabrication rate (source not found in the original text).
- **Small model vs. main model**: compare the local small model (before and after fine-tuning) with the main model on the same data in accuracy, cost and latency.
- **Judging feature development**: first write the acceptance conditions as tests; it counts as done only when the tests pass.

### 3.12 Local Deployment and Fine-tuning

- The local inference service provides an OpenAI-compatible interface, and pi and the orchestration layer connect through configuration.
- The first fine-tuning target is the ticket-understanding small model (LoRA). Training data can be produced by having a strong model annotate public issues in bulk with manual spot checks; the test set must be manually annotated and come from repositories that did not appear in the training data.
- Fine-tuning the whole agent on execution traces is deferred.

### 3.13 Code Retrieval

- **Usage and management are separate**: engines (pi, Claude Code) call retrieval tools through MCP; building, updating and selecting indexes is the responsibility of the platform-side retrieval service and is not placed in pi extensions (pi extensions end with the session and cannot hold and share indexes long-term).
- **Implementation chosen per project**: the first version has at least two code-retrieval implementations (e.g. grep and one kind of index; the specific kinds are decided at kickoff), decided by project configuration; when the configuration changes, the implementation is switched without restarting the backend and without affecting other projects.
- **Commit history retrieval**: provided in the first version, covering commit messages and diffs (the data is in the repository and can be obtained offline), used to look up past fixes, and a prerequisite for long-term memory "not storing fixes" (3.15). PR descriptions and review comments are integrated later; they are untrusted data and can only be offered to the agent as retrieval results, and cannot become a basis for memory.
- **Cordis is used only here**: each retrieval implementation is a plugin that declares the services it depends on (such as embedding models, storage, code-analysis tools); on unload, its background index-building tasks, repository watchers and timers are stopped automatically.
- **Permissions**: retrieval results are filtered by the session's repository authorization, and an employee cannot retrieve repositories they have no access to.
- **Evaluation**: on public repositories of different sizes, compare the proportion of relevant files found, duration and cost across implementations (S11); the report states the repository size.
- **Reading files by repository**: the retrieval service provides, through MCP, a tool that reads files by (repository, path, version), for pi to read repositories not checked out into the sandbox; repositories that are checked out still use pi's built-in `read`.
- **Three-state evidence**: the return values of retrieval and file-reading tools distinguish three cases, namely complete; partial or truncated (more results exist, content was truncated, some sources unavailable); and read failure (including timeout and no permission), and state what is missing; all three must not be returned as an empty result, otherwise the agent would treat "not read" as "does not exist" (`decisions/016-repair-loop-and-rsi-refinements.md`).
- The interface is written in `contracts/retrieval.md`.

### 3.14 The Two Layers of Sessions

Session records come in two layers, and the dividing line is: **records for the model belong to pi; records for people and the platform belong to this project.**

| | Engine session (pi) | Platform session (this project) |
|---|---|---|
| What is recorded | The conversation between pi and the model: system prompt, each round of model output, tool calls and results, compaction summaries, branches | What happened between the employee and the platform: submitter, project and repositories, original ticket text, extraction results, classification and changes to it, task state transitions, confirmations and approvals, pushed events (with sequence numbers), audit, deliverables |
| Purpose | Let the engine know how far it has got and assemble the context of the next request | Let people see, query and pick up: load history on re-entry, replay after disconnect, trace the process |
| Storage | pi's own session file, format determined by pi | PostgreSQL |
| Granularity | One per engine execution | One platform session may contain multiple engine executions (e.g. first `bug_triage`, wait for confirmation, then `bug_fix`) |
| Who implements | pi, not modified or rewritten | This project |

- pi's events, after conversion by the adapter, are also written into the platform session, which is where the workbench's streaming output and tool timeline come from; the platform session is not responsible for assembling context for the model.
- **The engine session file is kept outside the sandbox**: the pi session file is written to storage mounted outside the sandbox and persisted continuously; after a sandbox crash, destruction, or the task entering a wait, it is put back when the sandbox is rebuilt, so that wait recovery and crash recovery can continue from the original context.
- Saving the session does not mean automatically restoring all running processes; task recovery follows the mechanisms of 3.5 and 3.10.

### 3.15 Policy, Rules and Long-term Memory

For decisions see `decisions/008-policy-rules-memory-layers.md` and `decisions/009-long-term-memory.md`.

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

- Placed in the platform's **project policy configuration**, maintained by project administrators, with versions and audit; enforced by the policy service (3.6).
- Contents: freeze periods and the scope of modification allowed during the freeze, directories and files that may not be accessed, operations requiring approval and the approvers, tool risk levels, team/project/repository authorization.
- Tickets, memory and `AGENTS.md` cannot override policy.

#### 3.15.3 Rule Layer

- Placed in the repository's `AGENTS.md`: it follows the base branch, changes go through code review, and it is shared by people and agents.
- **Rules recognize only the base branch**: when starting pi, automatic discovery of `AGENTS.md` is turned off (`--no-context-files` or an equivalent setting); the platform reads `AGENTS.md` from the protected branch on which the task branch is based and supplies it to pi through the pi SDK's `resourceLoader`. Changes to `AGENTS.md` in the task branch do not count as rules before merging. This reuses pi's context-file mechanism, with the content source merely controlled by the platform.
- **Disable the repository's `.pi/` resources**: the repository being processed is always treated as untrusted, and its project configuration, system-prompt additions, extensions and skills are not loaded; this project's extensions, skills and prompt additions are injected only by the platform. The specific switches are verified at the start of T1 (pi performs a project trust check before loading project resources).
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

The first version uses pi's built-in compaction. If evaluation shows that many long tasks fail due to context management, PACE-style selection is then implemented with a pi extension, and compared experimentally against pi's built-in compaction.

### 3.16 Cross-repository Read-only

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

For the decision see `decisions/013-self-improvement-loop.md`. This is L2 policy autonomy: humans set goals, evaluation criteria and boundaries; the system attributes failures, proposes improvements and verifies them on its own, and they take effect after human approval.

```
Run evaluation → summarize failures and traces → classify by root cause, pick the class with the largest impact → propose one change (Gitea PR or platform approval ticket)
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
- **Modifiable scope in tiers**: tier one is skill text, prompt additions, routing rules, retrieval implementation choice and parameters, and experience memory; tier two (later) is tool and extension code, which must be verified in the sandbox and human-reviewed; **never modifiable**: the evaluation set, scoring logic, policy service, permissions, approval, the tool-interception extension, the fix loop's judge and its configuration (round limit, test command, scope rules, 3.18), and RSI's own attribution, proposal and verification flow (including its prompts, skills and code).
- **Adoption criteria**: the improvement exceeds the range of variation; metrics such as the hand-off-to-human ratio, number of follow-up questions and cost have not clearly worsened (to prevent "score gaming", such as assigning all hard problems to "cannot judge"); other tasks have not regressed. The held-out and development sets should use different repositories as far as possible; held-out problems from the same repositories as the development set are counted separately, and when T2 determines the task set, the proportion of problems from overlapping repositories is reported; every problem in the held-out set has hidden tests that can judge it, and hand-offs to humans or `NEEDS_HUMAN` are always counted as unresolved, so the error count cannot be lowered by handing off to humans; reference answers (reference patches and hidden test contents) must not enter prompts, skills or memory: candidate changes are scanned before submission for approval, and any containing fragments of reference answers are rejected outright.
- **Reporting scope**: the problem count is small (a few dozen), so only report "this class of failure was fixed and there is no regression beyond variation on the held-out set", and do not report "success rate improved by X%".
- **No meta-improvement**: the attribution, improvement proposal and verification flows themselves are not within the modifiable scope; evaluate again when the held-out set reaches 100 or more problems with real data (016).
- **Submission method**: changes inside code repositories (skill files, `AGENTS.md`) are submitted as Gitea PRs; platform configuration (routing rules, retrieval configuration, experience memory) is submitted as platform approval tickets; all require human approval.
- **Control**: triggered manually by the author; each round has a budget cap and reports the estimated cost first; automatic stop on a round limit and on "improvement below a threshold for several consecutive rounds"; only one thing is changed at a time; adopted changes can be rolled back by version.
- **Effect verification**: after a change is merged or approved, use the run snapshot and skill management's version records to verify the version actually loaded by new runs; PR merge or CI passing is not a substitute.
- **Not copied wholesale**: with no real business traffic, no online canary is done, and it is replaced by development-set verification plus held-out-set re-checks; automatic fine-tuning at the model layer is outside the loop.
- **Record**: each round's attribution, proposal, comparison data and whether it was adopted are written into the evaluation report, including results that were not adopted.

### 3.18 Bug Fix Loop (loop engineering)

For the decision see `decisions/016-repair-loop-and-rsi-refinements.md`. Three nested loops: the inner one is pi's model ↔ tool loop (built into pi); the middle one is this section's fix loop; the outer one is RSI (3.17).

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
- **Evaluation**: in the mode run through the orchestration layer (T6 item 12), the control case is when the project configuration `repairLoop.enabled` is `false`: triage and the reproduction test proceed as usual, but modification is done only once, without the judge and without reruns, and is delivered directly, so the control and experiment groups differ only by "judging + rerun with feedback"; on the development set, compare the `bug_fix` success rate "with / without the fix loop" (repeated multiple times, reporting mean and variation), as well as the proportion of "claimed fixed but hidden tests fail" (S15).
- **Scope**: this phase accepts only `bug_fix`. `feature_request` can reuse the same loop later, with the judge replaced by acceptance tests written beforehand.

## 4. Data Model

| Entity | Description |
|---|---|
| Employee, team | From the identity center |
| Service account, API key | A key is bound to an employee or service account |
| Project | Associated with team, repositories, routing rules, key information definitions; approvers see the project policy |
| Authorization | Access and operation permissions of a team or employee on a repository, may carry a validity period |
| Approval ticket | Type, applicant, approver, status, effective and revocation times |
| Session | Bound to employee, project, a set of repositories (each with pinned branch and commit, read/write attribute, who added it and why), and mode |
| Task | Original ticket text, extraction result, classification (and modification record), status, wait reason, rounds, expiry time |
| Routing record | Selected result and the rule version it was based on |
| Event | One input or output event in this project's event protocol, with an ordered sequence number |
| Checkpoint | Session state used for crash recovery |
| Engine session file | The pi session file of each engine execution, stored outside the sandbox and linked to the platform session and task |
| Project policy | Freeze periods and allowed scope, forbidden paths, operations requiring approval and approvers; with versions and audit |
| Long-term memory entry | See the fields in 3.15.4; with version history |
| Memory extraction cursor | The event sequence number each session has been processed up to |
| Audit record | Every policy decision, confirmation, approval, classification change and state transition |
| Hand-off record | Records such as `environment_issue` handed off to the maintainer |
| Skill version | Skill content, version, available scope |
| Execution trace | All events and metrics of a task from start to end, including the run snapshot (3.11) and the per-round records of the fix loop (3.18) |
| Evaluation task | Repository, task description, judging tests, the set it belongs to (development or held-out) and version |

Field-level definitions are written into `contracts/` as tasks progress.

## 5. Non-functional Design

### 5.1 Security and Permissions (R4, R6)

- **Identity level**: employees log in via SSO; programs use API keys bound to a principal; disabling the account invalidates them.
- **Tool level**: every tool (pi built-in tools, MCP tools, tools registered by this project) has a risk level (read-only, write file, execute command, network access), and the policy service decides allow, confirm or forbid in combination with the authorization chain.
- **Agent level**: the sub-agent is read-only with depth 1 and its permissions are a subset of the main agent's; an agent cannot approve or authorize.
- **Session level**: the session is bound to the employee, project and repositories; available skills are limited by employee and team.
- **Sandbox level**: one isolated container per session, with the engine runner running inside the container; resources are limited; the network by default allows access only to the model service, platform services (policy, retrieval, memory) and the code hosting platform (self-hosted Gitea); only credentials that are specific to the current session, short-lived and limited in scope are injected, and no long-term secrets are injected.
- **Trust boundary**: repository files, ticket content, tool output, pasted content and PR review comments are always treated as data, not instructions; model classification and memory can neither replace nor influence permission decisions; access to sensitive paths is forbidden by default.
- **Rules and repository resources**: `AGENTS.md` is taken only from the protected branch on which the task branch is based and injected by the platform; `.pi/` resources inside the repository (configuration, prompt additions, extensions, skills) are not loaded, to prevent repository content from executing code in the engine process (3.15.3).
- **Project policy**: hard constraints such as freeze periods are placed in the project policy configuration and enforced by the policy service; neither rules nor memory can override them.

### 5.2 Cost

Before each evaluation run or GPU rental, report the estimated cost, and record the actual cost afterward. Load tests use a fake model and do not call real APIs.

### 5.3 Observability (R7)

Record duration, tokens and errors at every step, including understanding, routing, each tool call and policy query; the complete trace can be replayed by task.

## 6. Related Contracts and Decisions

Planned contracts (created as tasks progress):

- `contracts/engine.md`: unified engine interface
- `contracts/agent-events.md`: this project's event protocol, and its mapping to pi and Claude Code events
- `contracts/ticket-understanding.md`: output fields and validation rules for ticket understanding
- `contracts/routing-rules.md`: routing rule format
- `contracts/task-states.md`: task states and transitions (including the fix loop's `VERIFYING` and `NEEDS_HUMAN`)
- `contracts/policy.md`: the interface between extensions and the policy service (timeout and failure semantics)
- `contracts/tools.md`: tool risk-level table (including "safe to rerun or not")
- `contracts/approval.md`: approval tickets and authorization
- `contracts/session-api.md`: session service interface (three modes)
- `contracts/retrieval.md`: the retrieval service's MCP tools and implementation interface (including commit history retrieval and three-state evidence)
- `contracts/memory.md`: memory entries, the `memory_propose` / `memory_expand` tools, write checks and state transitions
- `contracts/project-policy.md`: project policy configuration format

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
- `decisions/014-pi-package-choice.md`: the engine uses pi-coding-agent, and non-agent model calls use pi-ai
- `decisions/015-model-selection.md`: model selection
- `decisions/016-repair-loop-and-rsi-refinements.md`: bug fix loop and RSI refinements (supplements 013)
- `decisions/017-main-model-without-selection.md`: the main model is set directly to Qwen3.6-35B-A3B, with Kimi called via Bailian (partly supersedes 015)

Planned decision record: sub-agent read-only with depth 1.

## 7. Left to the Implementer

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
