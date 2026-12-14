# 008: Three layers: policy, rules, memory

- **Status**: Confirmed; partly revised by 018 (the policy service is narrowed to intercepting dangerous operations; centralized configuration of project policies is to be redesigned)
- **Date**: 2026-11-08
- **Related**: proposal.md R6, R13 / design.md 3.6, 3.15, 5.1

> Once confirmed, the body of this record is not modified. To change the decision, write a new record and change this record's status to "Superseded by NNN".

## Background

While designing long-term memory it became clear that "project memory" mixes three things of different natures: constraints that code must enforce (such as a freeze period), practices the team requires (such as "integration tests must connect to a real database"), and background facts that help judgment (such as where the dashboard is). The design already has a bottom line, "memory must never affect permission decisions"; if a freeze period were placed in memory, the policy service would ignore it, and the agent could still modify a frozen module.

Two security problems were also found: pi by default loads `AGENTS.md` from the working directory, which is the version checked out on the task branch, so an agent or ticket could use this to rewrite the rules; pi also loads project resources under `.pi/` in the repository, whose extensions execute code inside the pi process.

## Alternatives

| Option | Pros | Cons |
|---|---|---|
| A. Put everything into memory | One mechanism | Constraints such as freeze periods cannot be enforced; requirements and facts are mixed, with inconsistent approval standards |
| B. Two layers: memory + policy | Hard constraints can be enforced | Team conventions have no suitable place: either treated as memory (which goes stale and needs verification) or as policy (too heavy) |
| C. Three layers: policy + rules + memory | Each layer differs in decider, failure mode and whether verification is needed, so each fits its place; rules can reuse code review | The trust problem of the rules' source must be handled |

## How pi works

pi loads context files such as `AGENTS.md` / `CLAUDE.md` from the agent directory, the working directory and its ancestor directories; automatic discovery can be turned off with `--no-context-files`, and the SDK's `resourceLoader` allows the host to provide or replace context files. pi performs a project trust check before loading project resources (configuration, extensions, skills, etc.). pi has no permission system and no long-term memory.

## Decision

Adopt Option C:

- **Policy** (whether something may be done): project policy configuration, maintained by project administrators and enforced by the policy service; tickets, memory and rules cannot override it.
- **Rules** (how things should be done): `AGENTS.md` in the repository. Only the version on the protected branch on which the task branch is based is taken, injected by the platform through `resourceLoader`, with pi's automatic discovery turned off; changes in the task branch do not count as rules until merged.
- **Memory** (what to know while working): the memory service (see 009).
- Resources under `.pi/` in the repository are not loaded; this project's extensions, skills and prompt supplements are injected only by the platform.
- Classification is judged by the model, marked by code, and handed to the confirmation step when uncertain; personal preferences may take the form of requirements and still belong to memory.
- The first version provides an outlet for project-scope "must" corrections: a draft `AGENTS.md` is produced for the user to submit, and is simultaneously trialed for the proposer.

## Rationale

- The three layers differ completely in "who decides, how they expire, whether they are verified before use", and separating them makes the approval and execution method of each layer clear.
- Rules in the repository follow the base branch and reuse code review, shared by humans and agents; recognizing only the protected branch solves the problem of the task branch being tampered with.
- Reusing pi's context file mechanism and controlling only the content source does not violate "do not rebuild what pi provides".
- Disabling the repository's `.pi/` resources closes the path by which repository content executes code in the engine process.

## Consequences

- T1 must turn off `AGENTS.md` automatic discovery and have the platform provide it instead, and disable repository `.pi/` resources; the specific switches are verified when work starts.
- T3 must add project policy configuration (freeze periods, etc.).
- When writing memory, it must be compared against the protected branch's `AGENTS.md` for deduplication; when it contradicts the rules, the rules prevail.
- Poisoning tests must cover "task branch modifies `AGENTS.md`" and "repository contains a `.pi/` extension".
