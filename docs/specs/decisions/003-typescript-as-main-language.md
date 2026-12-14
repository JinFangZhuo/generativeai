# 003: TypeScript as the main language for backend and frontend

- **Status**: Confirmed; partly revised by 018 (the module list and the Cordis rationale are outdated)
- **Date**: 2026-11-08
- **Related**: supersedes 002 / proposal.md Section 5 (language) / design.md Sections 1, 2

> Once confirmed, the body of this record is not modified. To change the decision, write a new record and change this record's status to "Superseded by NNN".

## Background

002 decided on Python as the main language, with pi extensions limited to a thin TypeScript bridge. Later discussion added the orchestration layer: it must choose engines, retrievers and execution tools according to task type and project requirements, and assemble them. The author wants to use Cordis (a TypeScript plugin framework from Koishi, featuring dependency declaration and hot-swapping) for assembly. In addition, pi's extensions and SDK support only TypeScript, and the workbench frontend is also React + TypeScript.

## Alternatives

| Option | Pros | Cons |
|---|---|---|
| A. Keep 002 (Python as main language + thin TS bridge) | What the author must learn is concentrated in Python | If the orchestration layer uses Cordis it must be TS, which conflicts with 002; an extra layer of inter-process communication with pi |
| B. TS for both backend and frontend, Python for fine-tuning and evaluation | Same language as pi, Cordis and the frontend; the pi SDK and extension API can be used directly, with no bridge needed | Overturns 002; Python is the mainstream for AI backends in China; the author must learn Node backends |
| C. TS for the orchestration layer, Python for the rest of the backend | TS is used only where Cordis is needed | The backend is split across two languages, with cross-language debugging and more module boundaries |

## How pi works

pi is written in TypeScript and provides a TypeScript SDK for in-process embedding; extensions can also only be written in TypeScript.

## Decision

Adopt Option B:

- The backend (orchestration layer, engine adapters, session service, policy service, approval, sandbox management) and the workbench frontend all use TypeScript.
- Fine-tuning uses Python; evaluation will most likely use Python (to be decided when T2 starts).

## Rationale

- The orchestration layer uses Cordis for assembly, and Cordis is a TypeScript framework.
- Using the same language as pi allows direct use of pi's SDK and extension API, and the RPC + thin bridge structure from 002 is no longer needed.
- The backend uses only one language, avoiding the cross-language split of Option C.

## Consequences

- 002 is void, and its status is changed to "Superseded by 003".
- The author must learn Node / TypeScript backends instead of Python backends.
- Fine-tuning and evaluation remain Python, so the project has two languages, with the boundary between "training and evaluation" and "product backend".
- Whether the engine runs inside the sandbox container is still to be decided (design.md Section 8, first item); if it runs inside the container, an extension querying the policy service still involves one cross-container communication, and the requirements from 002 on "deny when unavailable, record latency, fast path" continue to apply.
- Cordis feasibility is verified when work starts.
