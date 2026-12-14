# 007: Cordis is used only inside the retrieval service

- **Status**: Confirmed; tightened by 018 (Cordis is not used at all; only the TypeScript interface is kept)
- **Date**: 2026-11-08
- **Related**: proposal.md R12 / design.md Sections 1, 3.13 / 003 (the rationale there that "the orchestration layer uses Cordis" is corrected by this record)

> Once confirmed, the body of this record is not modified. To change the decision, write a new record and change this record's status to "Superseded by NNN".

## Background

The author's architecture diagram contains a "Cordis pluggable execution layer", and the author wants to adopt the plugin-based ideas of DeepSeek Harness (dsh). dsh is an open-source agent harness from DeepSeek (TypeScript, MIT, developer preview), built on Cordis, with "everything is a plugin", even the agent loop being a plugin.

But this project already reuses pi as the engine, and pi has its own extension mechanism. The criterion the author proposed is: **Cordis is worth introducing only when there is a platform-level reuse need; if a capability is used only by pi, use a pi extension.**

## Alternatives

Check each place besides pi that might need pluginization:

| Location | Can pi extensions cover it | Multiple implementations in the first version | Conclusion |
|---|---|---|---|
| Inside the retrieval service: choosing an index per project | No (index construction, maintenance and selection are outside pi, long-running, shared across sessions and engines) | Yes, at least two | Use Cordis |
| Assembling platform capabilities per project (model, engine, delivery target, approval rules) | No | Partly | First version uses interfaces + project configuration |
| Enterprise external system integration (ticket sources, code hosting, identity center, notifications) | No | No | Later |
| Platform event subscribers (audit, observability, evaluation trajectories, memory writes) | Can only cover pi-internal events | Yes | An ordinary event bus is enough |
| Engine adapters (pi / Claude Code) | No | Two | A simple factory is enough |
| Orchestration-layer pipeline stages, workbench frontend | - | No | Over-engineering |

"Using dsh as the foundation" and "replacing the engine with dsh" were also considered: dsh already ships with sandbox, approval, sub-agents, skills and so on, which overlap with pi's positioning, and it is in preview with unstable interfaces, so neither is adopted.

## How pi works

pi has its own extension mechanism (registering tools, intercepting tool calls, event hooks), whose scope is a single pi session process, with a lifecycle ending with the session. pi has no long-running service layer shared across sessions.

## Decision

- Extensions inside the agent loop (tool interception, registering this project's tools) use **pi extensions**.
- Retrieval capabilities that need to be reused across engines and layers are provided to pi and Claude Code as an **MCP service**.
- **Cordis is used only inside the retrieval service**: multiple retrieval implementations (at least two in the first version, such as grep and one kind of index) act as plugins, assembled according to project configuration; Cordis manages the dependencies between implementations, background index building and incremental update tasks, and cleanup on switching.
- Other platform capabilities in the first version follow the "capability seam" idea, written as "interface + replaceable implementations + platform default configuration / project override", without Cordis.
- **Trigger for reconsideration**: when a platform capability gets a second implementation that must be chosen per project or switched at runtime, and plain interfaces plus configuration can hardly satisfy this, migrate it to Cordis.

## Rationale

- The retrieval service is the only place that simultaneously meets "outside pi, multiple implementations coexisting, assembled per project, with a long lifecycle and background tasks". Cordis's service injection, dependency declaration and revocable side effects correspond exactly to these needs.
- Elsewhere, either pi extensions can already cover it, or the first version has only one implementation, and using Cordis there would just be to pad keywords (anti-goal).
- The boundary is clear and can be explained in interviews: "pi extensions inside the loop, Cordis for multi-implementation capabilities at the platform layer, with the first use in the retrieval service."

## Consequences

- The rationale in 003 that "the orchestration layer uses Cordis for assembly" no longer holds; the other reasons for choosing TypeScript (pi's SDK and extensions, the frontend) still hold, and 003 is not voided.
- The first version must provide at least two retrieval implementations; otherwise the premise of this decision fails, and Cordis should not be introduced.
- The effect of each retrieval implementation (proportion of relevant files found, time, cost) must be evaluated, and the scale of the repositories used in testing stated honestly; a single machine and public data cannot test at the 300 GB level, and this must not be claimed.
- Cordis availability is verified when work on the retrieval service starts.
