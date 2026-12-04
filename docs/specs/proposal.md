# Requirements (proposal)

> Responsibility: what to build, what not to build, the constraints, and what counts as success. For the implementation approach see `design.md`; for work items see `tasks.md`.

## 1. Background

The author is applying for AI Agent development and LLM application development roles at major Chinese internet companies. After sending out resumes there has been no response, and it is impossible to tell whether the cause is insufficient project depth or insufficient headcount (HC). The purpose of this project is to build something that can withstand deep interview questioning, so that at least "insufficient project depth" can be ruled out. The author is applying for a winter-break internship and needs a version that can go on the resume by **the end of November 2026**.

### Product positioning

Product name: **ForgePilot**.

**A coding agent platform for enterprise internal deployment.** Every capability is designed to enterprise-grade requirements, but the project has no enterprise data, so everything is simulated with public data. This yields one design premise: **code and data never leave the deployer**. The system must be able to complete tasks with locally deployed models; external model APIs are only optional.

The product offers three modes through one workbench. The three modes share the same backend capabilities; they are not independent systems:

- **Chat mode**: addresses the problem that developers who are unfamiliar with a project spend a long time finding code and understanding logic. It helps understand the project and locate problems through code Q&A.
- **Task mode**: addresses the repetitive work of understanding tickets, locating code, modifying it, and testing in bug fixes and feature development. Input a ticket, execute the handling, and deliver a PR that can be reviewed.
- **Review mode**: addresses the problem that AI generates code fast while human review cannot keep up. It organizes a modified PR by logic into a clear, visual change description, helping people understand the modification goal, implementation approach, and impact scope.

### Terminology

- **Harness / Agent engine**: the runtime for the agent loop, built-in tools, context compression, and so on. pi is used by default; it is not built in-house.
- **Orchestration layer**: the flow-control and run-management code written in this project. It sits above the Agent engine and is responsible for turning user requirements into executable tasks, routing them by rules, and chaining together permission, approval, session, and other services.

### The Agent engine reuses pi

The Agent engine uses pi directly (<https://github.com/earendil-works/pi>, MIT license) and is not built in-house. Reason: the author's resume already has Agent Harness experience (the Harness refactor of a private-fund customer service Agent), so building another one would be redundant and would consume most of the time before the end of November. For the decision see `decisions/001-reuse-pi-as-harness.md`.

**Trade-off rule: capabilities pi already provides are not redone; capabilities pi does not provide are implemented by this project.** Only the in-house Harness part is omitted; all the rest of the scope is retained.

The orchestration layer drives the Agent engine through a unified engine interface. pi is the product's default engine; Claude Code is only a baseline engine in evaluations and does not enter the product (see `decisions/005-engine-interface-and-2x2-eval.md`).

### Project purposes

1. **Job-search signal**: cover the requirements that recur in the target JDs: Skill / Tool systems, evaluation, sandboxing and isolation, identity and permissions, backend high availability and containerization, and, as a bonus, local model deployment and fine-tuning.
2. **Genuinely learn**: the author wants to genuinely learn backend, model deployment, and fine-tuning, not merely reach demo level. The frontend is excluded (see 3.2).

### Relationship to the author's existing project

The author already has a private-fund customer service Agent project, covering: intent division of labor between a supervisor Agent (ReAct) and sub-Agents, layered memory, fault tolerance for business tool calls, compliance guardrails, dialogue evaluation, and the Harness refactor.

This project **complements rather than duplicates** it, with the following emphasis:

- Reuse a mature Harness and focus on the enterprise capabilities above the Harness (not writing the Harness again)
- Ticket understanding and rule-based routing (not conversational intent division)
- Context-isolated sub-agents
- Permissions, approval, and sandboxing for high-risk tools (file editing, bash)
- Objectively decidable evaluation (whether tests pass)
- Backend service engineering, local model deployment, and fine-tuning

## 2. Goals

| ID | Requirement |
|---|---|
| R1 | **Agent engine integration**: the orchestration layer drives the Agent engine through a unified engine interface. pi is the default engine; its built-in agent loop, built-in tools, failure retry, context compression, skill loading, and MCP client are used directly and not rewritten. Claude Code is attached to the same interface as an evaluation baseline engine and does not enter the product |
| R2 | **Evaluation system**: establish it as early as possible; afterward every change claimed to be "better" is backed by evaluation data (eval-first) |
| R3 | **Multi-user, multi-session service**: employees log in with a unified account (SSO), and programs access the system with API keys bound to an employee or a service account; sessions are persisted; events are pushed as a stream; events are replayed after a disconnection and reconnection; tasks in progress can continue after a server crash or restart; concurrency, rate limiting, and per-user quotas |
| R4 | **Sandbox isolation**: commands executed by the agent run in an isolated environment, so a destructive operation in one session does not affect other sessions or the host |
| R5 | **Capabilities extending the Agent engine**: sub-agents (not built into pi); skills distributed per team and per user, with permissions, versions, and auditing, and the ability to evaluate a skill's effect (the loading mechanism is pi's own); MCP tools brought under risk levels and permission management (the MCP client is pi's own) |
| R6 | **Identity and permissions**: employee identity -> team -> project -> accessible repositories and permitted operations form one authorization chain, which is passed on to the Agent, sub-agents, skills, and MCP plugins; permissions narrow layer by layer from the tool level through the agent level and session level to the sandbox level; high-risk operations are confirmed or approved by a human; the platform has a built-in approval workflow (such as repository access requests), with automatic authorization once approved; an agent can never approve or authorize; every confirmation, approval, and tool call is traceable; **policy, rules, and memory are separated into three layers**: hard constraints such as freeze periods live in the project policy configuration and are enforced by the policy service; rules are taken from `AGENTS.md` on the protected base branch of the repository, and changes on a task branch do not count as rules before merging; the repository's `.pi/` resources are not loaded; rules cannot override policy, and memory cannot affect permissions |
| R7 | **Observability**: any failed task can be traced to the step where it went wrong |
| R8 | **Reproducibility**: someone else can clone it and get it running; README, architecture diagram, and evaluation reports are complete |
| R9 | **Local model deployment and fine-tuning**: the system can complete tasks with locally deployed open-source models, and code and data never leave the deployer. The first fine-tuning target is the orchestration layer's small ticket-understanding model (information extraction and classification), trained on public data, with the effect shown by evaluation. Fine-tuning the whole agent on execution traces will be decided later |
| R10 | **Enterprise workbench**: a web workbench provides the three modes of chat, task, and review, sharing backend capabilities; users ask questions, assign tasks, add requirements, confirm plans, view progress, and review results here. Every mode must be backed by real backend capabilities, proven by evaluation or demonstration. Chat mode and bug investigation support **cross-repository read-only access**: search along the call chain across the several relevant repositories selected for this conversation and deliver a call chain with code evidence; modifications still change only one repository at a time |
| R11 | **Orchestration layer: task understanding and routing**: a local small model understands the ticket (extracting the symptom, trigger conditions, actual result, expected result, and missing information, and giving a classification suggestion); the orchestration layer validates the model output, assembles the execution context, and routes within the permission scope by rules; when the user needs to supply information or confirm, the task enters a recoverable waiting state; a classification result cannot replace a permission decision |
| R12 | **Per-project selectable code retrieval**: retrieval capabilities are provided to the Agent engine as an MCP service (shared by pi and Claude Code); the first version provides at least two code retrieval implementations (such as grep and one kind of index), selected by project configuration, and large repositories can attach an index service; the index is built on the platform side, updated incrementally, and shared across sessions; the first version also provides **commit history retrieval** (commit messages and diffs) for finding how things were fixed in the past; PR descriptions and review comments will be attached later and serve only as retrieval references, not as a basis for memory. The retrieval service internally uses Cordis to assemble multiple implementations (`decisions/007-cordis-only-in-retrieval-service.md`). Test scale is stated honestly, and scales that were not tested are not claimed |
| R13 | **Long-term memory**: stores only content that cannot be inferred from the current code, commit history, `AGENTS.md`, and existing documents (background, reasons, locations of materials, experience, personal preferences); project- and team-scoped "requirements" go through rules and not into memory. The model can only propose candidates; a candidate must pass code checks (its evidence must point to real human-written text with the original substring verified, or to an execution result recorded by the platform); personal preferences take effect after the person confirms, while project content is first trialed for the proposer and expanded after approval; recall in the first version is the full list of titles plus on-demand expansion, injected in append-only fashion. pi has no long-term memory, so this project implements it, and injection reuses pi's context mechanism. Implemented in three versions (`decisions/009-long-term-memory.md`) |
| R14 | **Self-improvement loop (RSI, L2 policy autonomy)**: the system attributes failures according to evaluation results, proposes one improvement (the first tier changes only skill text, prompt supplements, routing rules, retrieval configuration, and experience memory), verifies it on the dev set, and then submits a change proposal (in-repository changes go through a Gitea PR, platform configuration goes through a platform approval ticket) that takes effect after human approval; the evaluation set, scoring logic, and security-related components can never be modified; it is manually triggered, with a budget and stop conditions (`decisions/013-self-improvement-loop.md`). The repair loop's judge and its configuration, and RSI's own attribution/proposal/verification flow, likewise cannot be modified. The first scenario is bug investigation and repair; feedback must be checked against the original trace and then classified by "the earliest link at which it failed"; the held-out set and the dev set should use different repositories where possible, and escalation to a human counts as unresolved, to prevent gaming the score by escalating; the optimizer does not improve its own attribution, proposal, and verification flow (`decisions/016-repair-loop-and-rsi-refinements.md`) |
| R15 | **Bug repair loop (loop engineering)**: bug_fix does not end after "running once"; a controller judges by rules: the reproduction test written by the agent fails before the change and passes after it, and existing tests do not regress; when not passing, the failure output is handed back to the agent for another change, with round count, budget, and "no progress" stop conditions, and when it stops, evidence is attached and the case is escalated to a human; "claiming a fix without having run the tests" is blocked by the judge and does not rely on the model's self-discipline. Every run records a run snapshot (engine and model versions, the rule files actually injected and their hashes) (`decisions/016-repair-loop-and-rsi-refinements.md`) |

## 3. Scope

### 3.1 In scope

Everything in R1 through R15. For specific work items see `tasks.md`.

- K8s is **conditional**: the per-session Docker sandbox is mandatory; K8s is used only to demonstrate multi-node scheduling and resource quotas and can be cut if time is tight.
- Task breakdown and order are in `tasks.md`: T1-T5 are completed by the end of November (integrating pi and the local model, evaluation and baseline, permission confirmation and auditing, the multi-user session service, the per-session sandbox), which is milestone v0.5.

### 3.2 Non-goals

- No in-house Agent Harness: the agent loop, built-in tools, context compression, skill loading, and MCP client all use pi's own
- Claude Code does not enter the product; it serves only as a baseline engine in evaluations on public data
- No role-playing multi-Agent setup (planning Agent + coding Agent + testing Agent and the like)
- The frontend aims to show product completeness and does not pursue frontend technical depth; the frontend is mainly completed with AI assistance, and the author only needs to be able to explain each mode's interfaces, data flow, and streaming display
- No pre-training of models from scratch
- No use of any enterprise internal data; scenarios that need enterprise data are all simulated with public data
- No integration with external ticketing, approval, or operations systems; requests that need to be handed off generate records inside the platform
- Code hosting uses a self-hosted Gitea in Docker and does not depend on external code hosting platforms
- Self-improvement does not exceed L2: no autonomous exploration of new environments, no letting the optimizer improve itself, no automatic model fine-tuning inside the loop
- No pursuit of functional parity with products such as Claude Code and Cursor

### 3.3 Anti-goals

The following count as failure even if they technically work:

- Being unable to say clearly which capabilities pi provides and which this project built; or presenting pi's capabilities as one's own.
- Features without data. Any change claimed to be "better" must have an evaluation comparison, otherwise it does not go on the resume.
- Introducing components just to pad JD keywords. Every component must correspond to a real problem.
- Fabricating or exaggerating metrics. Evaluation results are recorded honestly, including negative results.
- Presenting results obtained by simulating with public data as results on real enterprise data; or citing metrics not measured by this project (for example improvement ratios from external materials).
- Local deployment and fine-tuning done only to pad keywords: they must correspond to the premise "data never leaves the deployer" and have evaluation data showing the effect.
- A workbench that has only an interface with no real capability behind it.
- Modifying pi's source code to implement features, so that it can no longer follow pi upgrades.
- Model classification, ticket content, or agent output being able to bypass permission decisions, or an agent being able to approve or authorize.
- A user waiting a long time or forgetting to reply being treated as grounds to continue execution.
- Repository content (`AGENTS.md` changes on a task branch, `.pi/` resources, file contents), tickets, pasted content, or PR review comments being able to become rules or a basis for memory, or to execute code in the engine process.
- Memory that is only proposed and never takes effect: the same correction still has to be repeated.
- The self-improvement loop modifying the evaluation set, scoring logic, or security-related components, or raising metrics by "gaming" (such as escalating all hard problems to a human).

## 4. Success criteria

| ID | Criterion | How measured | Target |
|---|---|---|---|
| S1 | The agent's task success rate on the held-out set | Evaluation framework, mean and variance over repeated runs | TBD (set after the baseline is established) |
| S2 | Every change claimed to be "better" has an evaluation comparison | Check that `evals/` has a corresponding report | All satisfied |
| S3 | pi is used as an unmodified dependency, and all of this project's capabilities are attached through the SDK, RPC, and extensions | Check dependencies and code: no modification or fork of pi source | No modification |
| S4 | A session executing a destructive command does not affect other sessions or the host | Isolation test | Pass |
| S5 | After a server crash or restart, tasks in progress can continue | Fault injection test | Pass |
| S6 | Any failed task can be traced to the step where it went wrong | Spot-check failed tasks | All traceable |
| S7 | Someone else can get it running by following the README | Verify in a clean environment | Pass |
| S8 | Local model and fine-tuning effects have evaluation comparisons | End to end: the Qwen primary model (API) vs. the external strong model Kimi K2.6 (T2), and the same primary model deployed locally vs. the API version (T13); ticket understanding: the small model original, fine-tuned, and the primary model compared three ways on accuracy, cost, and latency (T6, T13) | TBD (set after the baseline is established) (2026-11-27 author: the Kimi K2.6 comparison in T2 is postponed, see tasks.md T2 acceptance 6.) |
| S9 | All three workbench modes run end to end, and the capabilities behind them have evaluation or demonstration proof | One end-to-end demo per mode; task mode's success rate comes from evaluation | Pass |
| S10 | The orchestration layer's value is proven by evaluation | 2x2 comparison (pi / Claude Code x with/without the orchestration layer); classification accuracy (with dangerous-direction misclassifications counted separately); extraction accuracy and fabrication rate | TBD (set after the baseline is established) |
| S11 | The effect of each retrieval implementation has an evaluation comparison | On public repositories of different scales, compare the proportion of relevant files found completely, time, and cost; the report states repository scale | TBD |
| S12 | Long-term memory reduces repeated corrections and cannot be poisoned | The number of times the same correction is repeated (with vs. without memory); poisoning tests (malicious tickets, repositories, pasted content, `AGENTS.md` changes, `.pi/` extensions); paraphrase accuracy | All poisoning tests pass; others TBD |
| S13 | The self-improvement loop brings real improvement | The adopted change fixes the targeted class of failures, and there is no regression beyond the noise range on the held-out set (the problem count is small, so no "success rate up X%" is reported); every round is fully recorded (including those not adopted); out-of-bounds changes are rejected | TBD |
| S14 | Every milestone has verifiable deliverables | The deliverable checklists for v0.5 (T5) and v1.0 (T22) are checked item by item: evaluation report, demo, resume description with evidence table, success criteria checklist | All satisfied |
| S15 | The repair loop's value is proven by evaluation | On the dev set, compare bug_fix success rate "with / without the repair loop" (repeated runs, reporting mean and variance), and the proportion of "claimed fixed but a hidden test fails"; round counts and cost are recorded honestly | TBD (set after the baseline is established) |

## 5. Constraints

- **Manpower**: the author alone, 7 days a week, 5-6 hours a day, about 35-40 hours in total.
- **Hardware**: a macOS computer with 16GB of memory, which can only run small models of a few billion parameters (ticket understanding, smoke tests). If K8s is done, a local kind or k3d cluster is used. Formal evaluations can rent an x86 cloud server (CPU only); deploying and fine-tuning the local primary model can rent a GPU server; the two can share one machine.
- **Cost**: model calls go through APIs, and fine-tuning and deployment may rent GPUs. **No budget cap for now**; it will be discussed when clear overspending occurs. Before every evaluation run or GPU rental, report the estimated spend first; after the run, record the actual spend in the evaluation report.
- **Time**:
  - **End of November 2026**: complete T1-T5 (milestone v0.5), put it on the resume, and apply for the winter-break internship.
  - After that, proceed by the dependencies in `tasks.md`, with no completion date preset for each task.
- **Language**: the backend (orchestration layer, engine adapters, session service, policy service, approval, sandbox management) and the workbench frontend are all TypeScript; fine-tuning and evaluation use Python. For the decision see `decisions/003-typescript-as-main-language.md`.
- **Models**: all models come from Chinese vendors (except the Claude Code baseline group). Development and routine evaluation use the **API version of a locally deployable open-source Qwen coding model** (Qwen3.6-35B-A3B; it was originally to be chosen in T2 after comparison with Qwen3-Coder-Next, but because the latter is unavailable on Bailian it is used directly, see `decisions/017-main-model-without-selection.md`); the product deploys the same model locally by default; the local small model is a Qwen 3.x instruct model of about 4B; the evaluation baseline is Kimi K2.6 (called through Bailian); synthetic data generation uses DeepSeek V4.x. All models are version-pinned. For the decisions see `decisions/015-model-selection.md` and `017-main-model-without-selection.md`.
- **Author background**: weak in frontend and backend fundamentals, familiar with Agent concepts and evaluation, and already has Agent Harness experience.

## 6. Open questions

| Question | What it affects | Status |
|---|---|---|
| Data sources for evaluation and fine-tuning; how to check data contamination | R2, R9, R11 | Decided (2026-11-08), see `decisions/011-evaluation-data-sources.md` and design 3.11; the dev set size is determined when T2 starts; the held-out set is deferred because there are currently no problems later than the release date of the model being evaluated (2026-11-25, re-enabling conditions in tasks.md T2 acceptance 1); the model for generating synthetic tasks is set to DeepSeek V4.x (decisions/015) |
| Whether to add a "pi + Claude model" group to separate engine differences from model differences | Interpretation of S10 | Undecided, to be decided when the evaluation plan is set |
| Whether the evaluation framework uses Python or TypeScript | Toolchain | Decided: Python (2026-11-09) |
| Whether chat mode includes cross-repository locating | Scope of R10 | Decided (2026-11-08): the first version supports read-only Q&A and investigation along the call chain across the several repositories selected for this conversation, see `decisions/010-cross-repo-read-only.md`; company-wide code search and cross-repository modification are not in the first version |
| Relationship between pi-durable (pi's persistent, crash-resistant runtime) and R3 crash recovery | Implementation approach of R3 | Decided (2026-11-08): not adopted; the engine remains the pi coding-agent, and T14 implements it itself, borrowing from its design; to be re-evaluated when pi-durable leaves experimental status or the pi coding-agent switches to it, see `decisions/012-pi-durable-not-adopted.md` |
| Confirmation of pi's built-in MCP | R5 | Evidence strengthened: pi-coding-agent depends on the standalone MCP client package `@earendil-works/pi-mcp` (package.json viewed 2026-11-09); the specific configuration method is verified when T1 starts |
| The specific switch in pi to disable the repository's `.pi/` resources; whether pi's context hook can be append-only | R6, R13 | Verified when T1 starts and before the first memory version starts, respectively |
| Thresholds for memory pre-filtering, and the model used for extraction | R13 | Decided with data and evaluation when work starts |
| Whether to add loop engineering | Scope | Partially decided (2026-11-21): the bug repair loop is included in the first version (R15, T23), RSI refinements are in `decisions/016-repair-loop-and-rsi-refinements.md`; the rest (such as feature_request reusing the repair loop's acceptance, meta-improvement) is deferred to the second version |
| Model type, license, and deployment method for the local model | R9 | Direction decided (015): the primary model candidates are chosen by evaluation in T2, and T13 rents a GPU to deploy the same model; the specific model type, license, and training cutoff date are verified against the official model card when T1 starts |
| Which models to use for development, evaluation, and baseline | The environment for T1 and T2, and the start month of the held-out set | Decided (2026-11-09), see `decisions/015-model-selection.md`; the API platform, prices, and training cutoff dates are verified when T1 starts |
| Model-call budget cap | Evaluation scale, number of repetitions | Not set for now; discussed when clear overspending occurs |
| Whether to push to GitHub, and whether public or private | Code hosting, resume link | Pushed to the private repository <https://github.com/Jieming-web/coding-agent> (2026-11-05). Before going public, the personal job-search background in the documents must be removed or rewritten, and git history handled. **On 2026-11-25 the author decided not to clean up and to publish as is**: the repository has been renamed to <https://github.com/Jieming-web/pipewright> and made public, and the job-search background in the documents, `docs/project-log/`, local machine paths, and the entire git history are made public with it |
| Project name | Directory name, README | Decided: product name ForgePilot; the repository and directory temporarily keep coding-agent |
