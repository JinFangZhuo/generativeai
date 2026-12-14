# 001: Reuse pi as the Agent Harness

- **Status**: Confirmed; the principle "capabilities pi already provides are not rebuilt" is revised by 018
- **Date**: 2026-11-05
- **Related**: proposal.md Sections 1, R1, R5, 3.2 / design.md Sections 1, 2

> Once confirmed, the body of this record is not modified. To change the decision, write a new record and change this record's status to "Superseded by NNN".

## Background

The project was originally designed to build an Agent Harness from scratch in Python (agent loop, read/write/edit/bash tools, context compaction, etc.), drawing on pi's design ideas without reusing its code.

Two new constraints came up in discussion:

1. The author's resume already shows Agent Harness experience (the Harness refactor of a private-fund customer-service Agent). Building another one would show interviewers the same capability again.
2. The author is applying for a winter-break internship and needs a version that can go on the resume by the end of November 2026. Building a Harness from scratch would consume the first several weeks.

At the same time, the product positioning changed to enterprise internal deployment, which requires support for local models (code and data stay within the deploying party).

## Alternatives

| Option | Pros | Cons |
|---|---|---|
| A. Build the Harness in-house | Every design is hand-built, so trade-offs can be explained with the author's own data | Duplicates experience already on the resume; takes most of the time before the end of November; likely worse than a mature agent |
| B. Reuse pi | MIT license; can connect local models (`models.json` with an OpenAI-compatible address); has RPC mode and can be driven from Python; has an extension mechanism (the `tool_call` hook can intercept, new tools can be registered); time can be focused on what sits above the Harness | Extensions can only be written in TypeScript; pi has no permission system, no built-in sub-agents, and only handles a single session, so these must be built by us; depends on an external project's evolution |
| C. Reuse another framework (e.g. Claude Agent SDK, OpenAI Agents SDK) | Mature ecosystem | Some frameworks are tightly bound to specific vendors' models, and whether they satisfy the "local model" premise must be verified one by one; the author already uses pi as a reference |
| D. Read pi's source for a week instead of building | Can explain how a mature Harness does things | Can only relay someone else's trade-offs, with no data of one's own; produces no deliverable |

## How pi works

pi is a deliberately minimal Harness:

- It ships with the agent loop, built-in tools, context compaction (inserting a summary in place of older messages), and on-demand skill loading (the system prompt lists only the name, description and path, and the model reads `SKILL.md` when needed).
- According to the release coverage of Pi 1.0 (2026-10-01), MCP support is built in (to be verified against the official documentation).
- It deliberately does not build in sub-agents or plan mode, and recommends that those who need them install extension packages.
- It has no permission system; tools run with the operating system permissions of the process that launched pi, and the official recommendation is to isolate it with containers or similar.
- It offers four usage modes: interactive, print / JSON, RPC, and the TypeScript SDK.

## Decision

Adopt Option B: reuse pi as the Harness, used as an unmodified dependency.

Trade-off rule: **capabilities pi already provides are not rebuilt; capabilities pi lacks are implemented by this project.** Only the in-house Harness part is omitted, and all the rest of the scope is kept. Accordingly:

- Not building: agent loop, built-in tools, context compaction, skill loading mechanism, MCP client.
- Building: permissions and audit, sub-agents, skill distribution / permissions / versioning / effectiveness evaluation, risk levels for MCP tools, multi-session service, sandbox, evaluation, observability, local deployment and fine-tuning, enterprise workbench.

## Rationale

- Avoids duplicating the Harness experience already on the resume, and spends time on the parts that can produce new signal in interviews.
- pi satisfies the "local model" premise and provides two integration points, RPC and extensions, so this project's capabilities can be attached without modifying its source.
- What pi lacks is exactly what enterprise scenarios need (permissions, multiple sessions, isolation), and these become the main content of this project.

## Consequences

- The original proposal's "build a Harness from scratch in Python" and the related tasks (minimal agent loop, edit tool, context management) are void, and `tasks.md` needs to be rewritten.
- The original anti-goal "looks like a line-by-line rewrite of pi's source" no longer applies; it is replaced by "cannot explain which parts are provided by pi and which are done by this project".
- Some TypeScript needs to be written (see 002).
- Depends on pi's version evolution: when the RPC event format or extension API changes, the RPC host adapter and the thin bridge need adjusting. The service layer is based on this project's own event protocol to limit the impact.
- In interviews, one must be able to clearly separate the capabilities pi provides from those this project implements.
