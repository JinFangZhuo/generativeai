# Development Workflow

This file is the **single authoritative source** for the project's development workflow. The rules in `CLAUDE.md` are only a summary of this file. If the two conflict, this file prevails and `CLAUDE.md` should be corrected.

How to use it: you do not need to read the whole file every time. Read the section that matches your current stage:

| Current stage | Section to read |
|---|---|
| Creating or modifying spec documents | Section 2 |
| Starting to execute a task | Section 3 |
| Requirements, approach, or tasks have changed, or a result does not match expectations | Section 4 |
| Writing the prompt that starts execution | Appendix A |

---

## 1. Concepts and Value

This workflow serves two kinds of readers at once:

- **The author**: who must truly learn the material and be able to explain every design in an interview.
- **The AI**: which executes according to the agreed conventions and does not improvise.

It has to protect six things:

| Value | Mechanism |
|---|---|
| Less ambiguity | Write down scope, constraints, and success criteria before implementing, so a single requirement cannot be read several ways and disagreements surface before implementation |
| Agreements are retained | Specs are stored as project files that can be re-read, rather than living only in chat, so a new session or a successor can continue from confirmed requirements |
| Verifiable results | Define tests and acceptance criteria first and force the AI to actually run the tests; without verification evidence, nothing counts as done |
| Traceable code | Each step delivers an implementation note: what was done, design intent, where the code is, and deviations from the plan, so people can understand it quickly without reviewing line by line |
| Real learning | No distinction is made about who wrote the code; at the end of each step the author must pass a strict explain-back self-test |
| Credible evidence | Evaluation data maps one-to-one to code version, model, and task-set version, and negative results are recorded too |

---

## 2. Spec Structure

### 2.1 Directory

```
coding-agent/
├── CLAUDE.md                    # Spec index + summary of hard rules
├── docs/
│   ├── workflow.md              # This file: development workflow
│   ├── templates/               # Templates for each kind of document
│   ├── specs/                   # Defines "what it should be" (authoritative source)
│   │   ├── proposal.md          # Background, goals, scope and non-goals, success criteria, constraints
│   │   ├── design.md            # Architecture, module responsibilities, key flows, data model, non-functional design
│   │   ├── tasks.md             # Work items, inputs/outputs, dependencies, acceptance criteria, completion status
│   │   ├── contracts/           # Interface and data conventions split out as needed
│   │   └── decisions/           # Architecture decision records (ADRs) split out as needed
│   ├── plans/                   # Execution plan for a single task (output of writing-plans)
│   ├── reviews/                 # Implementation notes
│   └── evals/                   # Evaluation reports
├── src/
└── tests/
```

`specs/` holds the specs, i.e. "what it should be". `plans/`, `reviews/`, and `evals/` record "what we intend to do" and "what actually happened". They are not specs, so they live outside `specs/`.

### 2.2 Responsibilities of Each Document

| Document | Responsibility | Should not contain |
|---|---|---|
| `specs/proposal.md` | Project background, goals, requirement scope and non-goals, success criteria, constraints | Implementation approach |
| `specs/design.md` | System architecture, module responsibilities, key flows, data model, non-functional design | Work items and progress |
| `specs/contracts/*.md` | Interfaces between modules, input/output structures, behavioral conventions, error and state semantics | Internal implementation details |
| `specs/decisions/NNN-*.md` | Background, alternatives, decision, rationale, and status of important architectural trade-offs, plus "how pi does it" | Notes unrelated to the trade-off |
| `specs/tasks.md` | Step-level work items: goal, inputs/outputs, prerequisite dependencies, acceptance criteria, completion status | Execution details at the 1-hour granularity |
| `plans/date-topic.md` | Breaks one task from tasks.md into sub-tasks of about 1 hour each: files, interfaces, tests, verification commands | Re-copying acceptance criteria (only reference them) |
| `reviews/stepNN-topic.md` | What was done, design intent, code map, deviations from the plan, verification record, known limitations, explain-back self-test questions | Normative requirements |
| `evals/date-stepNN.md` | Code version, model, task-set version, repetition count, results, failure classification, cost, conclusions | Historical conclusions that were later edited |
| `project-log/stepNN-topic.md` | A phase learning summary for the author: how it was done, goals and core logic (main entry point, flow diagram, internal steps), hands-on practice, key learning content, interview Q&A and wording boundaries; generated by the project-logger skill, committed after the author has read and approved it | Normative requirements; numbers without a source; presenting unfinished or AI-implemented parts as completed or hand-written by the author |

Templates for each kind of document are in `docs/templates/`.

### 2.3 Organizing Principles

1. **Organize content by responsibility.** Requirements state what to do, what not to do, what constraints exist, and what counts as success; design states how to implement; tasks state the concrete work, dependencies, and acceptance criteria. Content of different responsibilities is not mixed in one document.
2. **Provide the necessary context around a task.** When the AI executes a task it can obtain global context (goals, architecture, and core constraints), task context (the current task's description, inputs/outputs, and acceptance criteria), and prerequisite context (existing code and modules depended upon).
3. **Provide clear entry points and references.** `CLAUDE.md` provides the spec index and necessary summaries; when executing a task, reference the relevant spec sections and existing code locations.
4. **Single authoritative source.** Each convention is defined in exactly one place; other documents use it by reference or necessary summary, to avoid contradictions from maintaining it independently in several places. For example, acceptance criteria are written only in `tasks.md`, and `plans/` and `reviews/` only reference them.

### 2.4 How Much Detail to Write

The standard is "just enough for the AI to execute": key requirements are not left for the AI to guess, and local coding details need not be specified in advance.

- **Requirement-level demands must be explicit**: functional scope, output results, performance targets, exception-handling boundaries, and so on, written in `proposal.md`.
- **Architecture-level choices are made explicit in the design**: module division, interfaces, data model, and important approaches, written in `design.md`, `contracts/`, or `decisions/`.
- **Details that only affect how the code is written and do not change the final behavior are left to the AI**: but it must still follow the project's existing coding conventions.

- **Signs of too little detail**: the AI often guesses key behavior wrong and has to be corrected repeatedly in conversation. The requirements involved in those corrections should be added back to the relevant spec (see 4.5).
- **Signs of too much detail**: even local code style that does not affect final behavior is specified item by item, the document becomes a line-by-line description of the code, and maintenance cost exceeds the benefit.

### 2.5 Division of Labor Between tasks.md and plans/

- `tasks.md` is written only down to the step level (currently T1-T23, plus tasks added later). This layer is relatively stable.
- Only when a task is started is it broken into sub-tasks of about 1 hour each with writing-plans and written into `plans/`. Later steps will be changed by the actual results of earlier ones, so splitting them finely in advance is mostly wasted effort.
- Sub-task format: goal, files to modify, implementation classes and function signatures, acceptance method, test commands.
- External dependencies (model APIs, network, containers) always use Fakes or Mocks in unit tests.
- Progress markers: `[ ]` not started, `[~]` in progress, `[x]` completed, with completion date and a one-line note.

---

## 3. Execution Flow

### 3.1 Flow Overview

```
1. Pick a task whose prerequisites are satisfied
   └ From tasks.md, pick a task whose dependencies are all [x]
   └ Use writing-plans to break it into sub-tasks of about 1 hour each, write them into plans/, and start only after the author has reviewed
   └ Take the next sub-task from the plan in order
        ↓
2. Gather the three kinds of context (each has a fixed source)
   ├ Global: CLAUDE.md → relevant sections of proposal.md and design.md → global constraints in the plan header
   ├ Task: the sub-task's description in the plan + this task's acceptance criteria in tasks.md
   └ Prerequisite: the Interfaces field in the sub-task description + file locations of the code depended upon + relevant contracts/
        ↓
3. Implement code and tests based on the context (write the test first and watch it fail, then write the implementation)
        ↓
4. Actually run the tests and check against the acceptance criteria (must be run on the spot, with the output read)
        ↓
5. Does it pass acceptance?
   ├ No, it is a code bug → fix → re-verify → back to 4
   ├ No, it is a problem in the plan or spec → stop and ask the author → record after the author decides → back to 3
   └ Yes → record the verification results, commit locally → 6
        ↓
6. Any tasks left?
   ├ More sub-tasks in the plan → back to 1 for the next one
   └ All sub-tasks of this task are done → task closing gate (see 3.4):
        a. Overall code review
        b. Check against the acceptance criteria in tasks.md item by item
        c. If agent behavior changed, run the evaluation and write it into evals/
        d. Write the implementation note reviews/stepNN.md
        e. Generate the phase learning summary project-log/stepNN.md, which the author reads first
        f. Strict explain-back self-test
        g. Explicit author approval
      → mark [x] in tasks.md, merge back to main with the author's approval → back to 1 to select the next task
   └ All tasks complete → finish
```

### 3.2 Six Stages

#### 1. Select the task to execute now

First select from `specs/tasks.md` a task that is not yet completed and whose prerequisite dependencies are satisfied, and be clear about what this round will deliver. On the first run, start from a task with no prerequisite dependencies; when some results already exist, choose a task that can be advanced based on the current progress.

Determine the task first, then gather context around it, rather than stuffing all documents to the AI first and letting it decide on its own what to do.

Before starting, use writing-plans to break the task into sub-tasks written into `plans/`, and start only after the author has reviewed it. The Spec field in the plan header points to the corresponding entries in `proposal.md`, `design.md`, and `tasks.md`, as well as the relevant `contracts/`.

#### 2. Gather the three kinds of context according to the task

Once the current task is determined, gather three kinds of information related to it. Re-gather for every task; do not carry over the context of the previous task.

| Context | What it contains | Where to get it |
|---|---|---|
| Global context | Project goals, architecture, and the constraints the current task involves | Through the index in `CLAUDE.md`, read `specs/proposal.md`, `specs/design.md`, and the relevant contract sections; the global constraints in the plan header |
| Task context | The current task's description, inputs/outputs, and acceptance criteria | The current task entry in `specs/tasks.md`; the corresponding sub-task description in `plans/` |
| Prerequisite context | Existing code and modules the current task depends on, to avoid duplicated implementation or inconsistent interfaces | Code and tests produced by prerequisite tasks and existing shared modules; the Interfaces field in the sub-task description |

#### 3. Implement code and tests

Implement the code according to the current task and the relevant specs, and write the corresponding tests at the same time. The implementation follows the module boundaries and interface conventions in the design, and the tests check the behavior to be delivered against the task's acceptance criteria.

- Write the test first and see it fail, then write the implementation (superpowers:test-driven-development).
- For the division of labor among tests, see 3.5.

The output of this stage is code and tests; the task cannot yet be considered complete on that basis.

#### 4. Run verification; fix if it fails

Actually run the tests and check the results item by item against the acceptance criteria of the current task in `specs/tasks.md`; when requirement or interface behavior is involved, also check `specs/proposal.md` and the corresponding contract definitions. It must be run on the spot and the output must be read (superpowers:verification-before-completion).

- **Failed**: fix the current task based on the failure and run verification again. The same task gets at most **3 rounds** of rework. On a spec conflict, an environment block, or reaching the rework limit, pause and report instead of retrying endlessly (see 3.3).
- **Passed**: proceed to the step of recording results and marking completion.

"The code has been generated" is not a completion condition; "acceptance has passed" is. Checks that were not run must be noted as such and cannot be treated as passed.

#### 5. Record results and mark the task complete

After acceptance passes, record the checks actually run and their results, then update the completion status. Do not assume the AI will automatically write progress back; the division of responsibility is:

- **Sub-tasks (plans/)**: the AI ticks them after verification passes and records the commands actually run and their results.
- **Tasks (tasks.md)**: after all sub-tasks are done, first pass the task closing gate (3.4). The AI is responsible for writing the status, completion date, one-line note, and verification record; **it may be marked `[x]` only after the author approves**.

#### 6. Select the next task and continue the loop

Check whether `specs/tasks.md` still has incomplete tasks: if so, go back to step 1, select the next item whose prerequisite dependencies are satisfied, and re-gather the context related to it; if not, end this round of execution. If incomplete tasks remain but none is executable, report the dependency or blocking problem and do not spin idly.

### 3.3 Stop and Ask the Author When You Hit a Problem

This project overrides the default rule of superpowers execution skills, "do not pause during execution; the AI decides on its own".

**Must stop and ask the author:**

- The spec or plan is not clear, and different approaches would change the agent's behavior
- The plan contradicts the spec, or the interfaces between earlier and later tasks do not match
- Wanting to deviate from the plan: doing more, doing less, or doing it a different way
- Test or evaluation results do not match expectations, and the cause may be an error in the plan or spec itself
- The same task has reached the 3-round rework limit, or an environment block occurs (missing dependency, API unavailable, etc.)
- Irreversible or destructive operations, security-related operations, operations that affect anything outside the workspace
- When unsure whether a problem is an "implementation error" or a "spec omission" (see 4.2 Path 1), always treat it as a "spec omission" and stop

**No need to ask; the AI may decide on its own:**

- Details that only affect how it is written and not behavior: variable names, helper-function splitting, loop style, etc., but the project's coding conventions must be followed
- Code bugs where the spec is correct and only the implementation is wrong: find the root cause with superpowers:systematic-debugging, first write a test that reproduces the problem, then fix it; record the fix in the implementation note

**How to ask:**

Say where you are stuck, what approaches exist, and the impact of each, and give a recommendation. After the author decides, record the decision in the current task's implementation note; for important architectural trade-offs, write a separate decision record.

**Deviations from the plan must be recorded (hard rule, author 2026-11-25):**

- Any deviation from the plan, whether proposed by the AI, a collaborator, or a future automatic RSI improvement, must be written as an entry in the "Deviations from the plan" section of the current task's implementation note, stating the **proposer, rationale, evidence, and confirmer**.
- A deviation without an author confirmation record means the sub-task it belongs to cannot be ticked as complete.
- "Author decision" and "author confirmation" may only be written where the author's own words can be quoted or their source indicated; otherwise write "proposed by so-and-so, checked by so-and-so, pending author confirmation".

### 3.4 Task Closing Gate

For a task in tasks.md to be marked `[x]`, it must pass the following in order:

1. All sub-tasks are complete, all tests pass, and an overall code review has been done (superpowers:requesting-code-review)
2. Check against the acceptance criteria of `tasks.md` item by item, not relying solely on "tests pass"
3. If agent behavior changed, run the evaluation and write it into `evals/`
4. Write the implementation note `reviews/stepNN-topic.md`, including the "Verification record" and "Deviations from the plan" sections. Rulings and fixed bugs in the superpowers execution ledger are transferred here before the ledger is deleted
5. Closing consistency check (see 4.6)
6. Generate the phase learning summary `project-log/stepNN-topic.md` (project-logger skill): the author reads it first, asks about anything not understood on the spot, and commits it after approving. It helps the author understand and review and does not replace the implementation note
7. **Strict explain-back self-test**: the AI asks the questions from the explain-back self-test in the implementation note, and the author answers without looking at the code. If the author cannot answer, the task does not count as complete; continue only after understanding
8. Explicit author approval

### 3.5 Division of Labor in Testing

- **Deterministic logic** (tool execution, context trimming, event protocol, etc.) uses unit tests, and the model is always a Fake.
- **Overall agent performance** uses evaluation, looking at statistical results.
- Neither can substitute for the other.

### 3.6 Commit and Release Permissions

- The AI may make **local commits** on the task branch, one per sub-task.
- **Pushing, merging back to main, tagging, and releasing** require the author's approval.

### 3.7 How to Drive Progress with the AI

#### 3.7.1 Prompt: Be clear about how this round proceeds

The prompt is the trigger that starts execution. Beyond "implement according to the spec", it should also make clear:

- Whether this round does only one task, or several in a row following dependencies
- Which files and sections to use to gather context
- How to verify after completion
- Whether the AI or the author updates progress
- Under what circumstances to stop

If you want continuous progress, change the scope to a specified set of tasks and require "after the previous task passes acceptance, select the next item whose dependencies are satisfied". Different models respond to instructions differently, and different harnesses handle context loading, permissions, and task state differently, so the prompt must be adapted to the actual framework and task; do not copy it and assume every behavior will happen.

For the template, see Appendix A.

#### 3.7.2 Agent Orchestration: Decide who does the work and how it is handed off

- For simple tasks use one agent: it reads the specs, implements, and verifies.
- Consider multiple agents only when there are many tasks, there is independent work, or independent review is needed: the main agent dispatches and aggregates, and sub-agents do scoped implementation or review.
- When dispatching, give the task number, spec references, prerequisite artifacts, modification boundaries, and acceptance requirements; do not assume the sub-agent already knows all the background of the main session.
- For independent tasks it is enough for the sub-agent to return changes, test evidence, and blockers to the main agent; there is no need for all agents to communicate with each other. When interface negotiation is really needed, first confirm that the framework supports the relevant communication, and agree on who confirms changes and who updates progress. A communication mechanism cannot replace a unified interface contract.
- Parallelism is not the default choice. Only tasks whose prerequisite dependencies are satisfied and whose modification scope and shared resources do not conflict are suitable for parallel work, and integration verification is still done uniformly at the end.
- In Claude Code:
  - Use sub-agents by default (superpowers:subagent-driven-development or superpowers:executing-plans).
  - Multi-agent orchestration (Workflow, etc.) consumes a large number of tokens and is enabled only when the author explicitly requests it.
  - **A sub-agent is destroyed after finishing one task**, to avoid context rot.
  - **Use only about 50% of the context**: split sub-tasks small enough that a sub-agent can finish with less than half of its context; when the main session has used about half, hand off to a new session through `tasks.md`, `plans/`, and the execution ledger, without waiting for automatic compaction.

#### 3.7.3 Progress Modes: Decide the pace of execution

- **Plan and execute**: first form or check the plan, then execute step by step. `proposal.md` provides the goals, `design.md` provides the constraints, and `tasks.md` carries the plan. The AI may assist with planning, and execution starts after the author confirms; when a clear plan already exists there is no need to re-decompose it; when a problem is found in the plan or spec, give feedback and adjust rather than changing goals unilaterally while writing.
- **Generate and review**: after implementation, check against the spec, rework any non-conforming items, and continue once they pass. It can be done by one agent in phases or handed to an independent review agent; both approaches need actual verification evidence and a rework limit.
- **Guardrail sandwich**: before execution, check scope, permissions, and necessary inputs; after execution, check the output and acceptance results. Rules suited to mechanical checking are enforced through the harness's permission mechanism, hooks, or test scripts, not just reminded in the prompt (recommended configuration in Appendix B).

These modes can be combined. For example, "check the plan → execute the current task → test and review → record results → next task" is a lightweight way to arrange progress. There is no need to build an extra framework just to use the modes.

#### 3.7.4 Tools and Skills: Prepare execution and acceptance capabilities in advance

Writing the acceptance method in a document does not mean the AI already has the corresponding capability. Before each task starts, list in the plan the execution and acceptance environment it needs (for example Docker, a kind cluster, model API keys, test repositories for evaluation), and **check first whether they are available**. If not available, stop and report, and the author decides whether to supply the capability or change the approach.

---

## 4. Change and Version Maintenance

### 4.1 Principles

**Find the most upstream affected layer, start modifying from there, then check the impact downward.** First determine which layer the problem lies in, rather than changing code directly whenever something changes, and rather than rewriting all the specs every time.

```
Requirements (proposal.md)
     ↓
Design (design.md, contracts / ADRs)
     ↓
Tasks (tasks.md)
     ↓
Implementation (code)
     ↓
Verification (tests and acceptance)
```

The arrows indicate dependencies to check; not every layer must be modified. Contracts and ADRs are design-related material and do not form a separate stage.

| Type of change | Starting point of modification | Corresponding material |
|---|---|---|
| Requirement change | Requirements | `proposal.md` |
| Approach change | Design | `design.md`, contracts / ADRs |
| Task adjustment | Tasks | `tasks.md` |
| Ordinary implementation bug | Implementation | Code |

When requirements change, check design, tasks, implementation, and tests downward; if the code merely fails to follow the correct spec, fix it at the implementation layer, and do not work backwards by changing the requirements to accommodate the faulty code.

**Who judges**: the AI first reproduces the problem, decides which of the paths below it belongs to, reports the judgment and the affected scope to the author, and modifies only after the author confirms. The only exception is Path 1 case A (spec correct, implementation wrong), which the AI fixes directly per 3.3.

### 4.2 Four Handling Paths

**Path 1: The result does not match expectations**

Reproduce first, then judge the deviation against the spec.

- **Case A: the spec is correct, the implementation is wrong.** Fix the code, first adding a test that reproduces the problem, then run the relevant regression. Do not relax the acceptance criteria just to make the tests pass.
- **Case B: the code conforms to the current spec, but the spec omits behavior that is actually needed, or the interface cannot express the expected result.** This is not just an implementation bug. First clarify the expectation, trace back to the requirement or design that needs correcting, and move to Path 2 or Path 3, rather than only patching the code.
- **When unsure whether it is A or B, treat it as B and stop to ask the author.**

**Path 2: Requirements changed during execution**

First pause the affected tasks, confirm the new goals, scope, and acceptance criteria, and update `proposal.md`; then check whether design and contracts need adjusting, whether tasks need to be added, removed, or re-split, and which existing code and tests need modification. Unaffected results are kept; there is no need to start over.

After the impact has been synchronized, continue execution based on the updated specs. Affected completed tasks are reopened or new tasks are added per 4.3; the old completion status cannot be used as evidence that the new requirements are met.

**Path 3: Requirements unchanged, but the interface or technical approach needs adjustment**

Start modifying from `design.md` and the relevant contracts, and record an ADR when key architectural trade-offs are involved. Then check the affected tasks, interface callers, implementation, and tests, and continue after updating; when the original requirements still hold, there is no need to rewrite the requirements spec.

If the "approach adjustment" actually changes user-visible behavior, functional scope, or success criteria, go back to Path 2 first to confirm the requirements; a requirement change must not be hidden inside a technical modification.

**Path 4: Requirements and design unchanged, but task granularity or order is unreasonable**

Adjust `tasks.md` directly: split overly large tasks, correct dependencies, clarify each item's deliverables and acceptance conditions, and synchronize the subsequent execution arrangements. Existing results need to be mapped onto the adjusted tasks to avoid duplicated implementation or missed verification.

If, while adjusting tasks, you find that module responsibilities or interfaces must change, the impact has gone beyond the task layer; go back to Path 3 and adjust the design first.

**Summary**: start from the most upstream affected layer and check downward; not every layer must be modified. Modify only what is affected, and confirm completion after re-verification.

### 4.3 History Maintenance

- **Do not keep conflicts**: when the current spec becomes invalid, make the current content reflect the new requirements and design, and do not keep mutually conflicting active descriptions long-term.
- **History goes into the repository**: specs and code are both under version control, and history is preserved by Git.
- **Decision records are append-only**: an ADR is no longer modified once confirmed. When a key decision is superseded, append a new ADR recording the supersession (the old ADR's status changes to "superseded by NNN"), and keep the rationale of the old decision.
- **Task status**:
  - Completed tasks stay in `tasks.md`, marked `[x]`, and are not archived. Consider archiving only when tasks exceed about 30 items.
  - Acceptance criteria unchanged but the code supporting them was modified: reopen, mark `[~]`, and pass the closing gate again.
  - New requirements bring new acceptance criteria: add a new task; the old task stays `[x]` with the note "extended by Txx".
- **Record-type documents are append-only**: evaluation reports and implementation notes record "what actually happened at the time" and their body is not modified. State at the top the spec version (commit) they are based on; when a spec change makes old conclusions no longer applicable, only append one line at the top: "This report is based on an old spec; for the latest results see xxx".

### 4.4 Versions and Commits

- The `main` branch always keeps its tests green.
- Each task gets a branch, for example `step-02-edit-tool`, worked on in an isolated workspace (superpowers:using-git-worktrees).
- Commit message format: `type(stepNN): description`, where type is one of `feat`, `fix`, `test`, `refactor`, `docs`, `eval`. For example `feat(step02): edit tool supports unique-match validation`.
- After a task is merged back to `main`, tag it, for example `step-02`. Milestones get an extra version number: `v0.5` (T5 complete, can go on a resume and be used to apply for winter internships), `v1.0` (T22 complete). The `stepNN` in branch names, commit messages, and tags corresponds one-to-one to the task number `TNN` in `tasks.md`.
- Pure wording fixes are edited directly, with commit type `docs`.
- Evaluation and version correspondence: each evaluation report states the code commit and tag, model name and version, task-set version, and repetition count. The task set itself is also versioned; after the questions change, old data cannot be compared directly, and the baseline must be rerun with the new task set.

### 4.5 Feedback Loop for Specs

When the same kind of problem is corrected a second time in conversation, the AI should propose adding the corresponding requirement to the relevant spec or `CLAUDE.md`, and modify it after the author agrees.

### 4.6 Closing Consistency Check

At the close of each task, check:

- The status, completion date, and note in `tasks.md` have been updated
- The spec index in `CLAUDE.md` is not out of date
- Links between documents are not broken
- The specs involved in this task are consistent with the code behavior, and no mutually conflicting descriptions remain

---

## Appendix A: Prompt Template for Starting Execution

**Execute a single task:**

```
This round executes only <task number> in specs/tasks.md.

First gather context per section 3 of docs/workflow.md:
read <section> of proposal.md, <section> of design.md,
and <section> of specs/contracts/<file>,
then look at <module paths produced by prerequisite tasks> and the project's existing test approach.

Use writing-plans to break the task into sub-tasks written into plans/, and let me review before starting.

Actually run the checks per the acceptance criteria of <task number>, and report the modified files, commands, and results.
After a sub-task passes verification you tick it and record the evidence; after the whole task is complete,
go through the closing gate per workflow.md 3.4, and only after I agree may it be marked [x] in tasks.md. Do not continue to the next task.

On the situations listed in workflow.md 3.3, stop and report.
Checks that were not run must not be marked as passed. You may commit locally on the task branch; do not push, merge, or release.
```

**Execute several tasks in a row:** change the first line to "This round executes <set of task numbers> in dependency order", and add "after the previous task passes the closing gate and I agree, select the next item whose dependencies are satisfied".

---

## Appendix B: Suggested Permission Configuration (Not Enabled)

The following configuration can turn some rules from "prompt requirements" into "mechanical enforcement"; whether to enable it is the author's decision. Put it in the project's `.claude/settings.json`:

```json
{
  "permissions": {
    "deny": [
      "Bash(git push:*)",
      "Bash(git merge:*)",
      "Bash(git tag:*)"
    ]
  }
}
```

Once enabled, the AI cannot push, merge, or tag on its own; when needed, the author performs them manually or temporarily adjusts the configuration.
