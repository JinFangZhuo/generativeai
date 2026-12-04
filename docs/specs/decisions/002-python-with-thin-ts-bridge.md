# 002: Python as the main language, with pi extensions limited to a thin TypeScript bridge

- **Status**: Superseded by 003
- **Date**: 2026-11-05
- **Related**: proposal.md Section 5 (language), R1, R6 / design.md Sections 1, 2, 3.2

> Once confirmed, the body of this record is not modified. To change the decision, write a new record and change this record's status to "Superseded by NNN".

## Background

After reusing pi (see 001), there are two kinds of places where this project must connect to pi:

- Things that must be attached inside the pi process: interception before tool execution (permissions, confirmation) and registering new tools (sub-agents, enterprise tools). pi's extensions and SDK support only TypeScript / Node.js.
- Things that can live on either side: the service layer, sandbox, evaluation, fine-tuning, observability. Of these, the evaluation and fine-tuning ecosystems are mostly in Python.

So Python will certainly be present; what remains to decide is how much TypeScript to write.

## Alternatives

| Option | Pros | Cons |
|---|---|---|
| A. Python service + logic carried by TS extensions | All logic that interacts with pi is inside the pi process, with no extra communication | Logic is spread across two languages; the author must write core code in two languages; cross-language debugging |
| B. Switch entirely to TypeScript (Node service layer, calling the pi SDK in-process) | Same language as pi, can use the SDK directly | Evaluation and fine-tuning still need Python; Python is the mainstream for AI backends in China; the author would have to learn Node backends |
| C. Python as the main language, with TS only for a thin bridge | What the author must learn is concentrated in Python; policy lives outside the pi process, so even a manipulated agent cannot change policy; small TS codebase (estimated one to two hundred lines, excluding business logic) | One extra inter-process communication per tool call; the policy service becomes a single point and unavailability must be handled |

## How pi works

pi itself is written in TypeScript. The official recommendation is for non-Node hosts to integrate through RPC or JSON mode as a child process; extensions run inside the pi process and have the same operating system permissions as pi.

## Decision

Adopt Option C:

- The service layer, policy service, sub-agent service, skill management, evaluation and fine-tuning use Python.
- The pi extension is only a thin TypeScript bridge: before `tool_call` it forwards the call to the Python policy service and enforces its decision; tools registered by this project are forwarded to Python at execution time; confirmation prompts are forwarded as-is. The bridge contains no policy judgment or business logic.
- Sub-agents are implemented by Python starting a separate read-only pi process.

Additional requirements:

1. **Deny when unavailable**: if the policy service cannot be reached or times out, execution is always denied.
2. **Record forwarding latency separately**: use real evaluation data to judge whether this hop affects latency.
3. **Fast path as a fallback**: if the data shows this hop significantly slows tasks, move the simplest and most common judgments (such as allowing read-only tools directly) down into the bridge to be done locally.

## Rationale

- Time is tight (end of November) and the author's frontend/backend foundation is relatively weak, so concentrating what must be learned in one language saves the most time.
- Evaluation and fine-tuning must use Python regardless.
- Separating policy from execution is a design that can be explained as a security feature: the policy decision point is outside the agent process.
- The author cares about latency. By order-of-magnitude estimate, one forward on the local machine or intranet takes about 0.1 ms to a few ms, while one round of model inference takes about 1 to 30 seconds and a whole task takes minutes, so forwarding is expected to be under one thousandth of the total. This is an estimate; measured evaluation data prevails.
- One of the original reasons for choosing Python, "avoid looking like a copy of pi", no longer holds now that pi is openly reused; this decision does not rely on that reason.

## Consequences

- The interface between the bridge and the Python service must be defined (`contracts/bridge.md`), including timeout and failure semantics.
- The availability of the policy service directly affects all tool calls, so it needs timeouts, denial and monitoring.
- The workbench frontend separately uses React + TypeScript and is outside the scope of this decision (the frontend aims to show product completeness and is mainly done with AI assistance; see proposal 3.2).
