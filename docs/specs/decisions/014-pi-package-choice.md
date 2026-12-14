# 014: Use pi-coding-agent for the engine and pi-ai for non-agent model calls

- **Status**: Superseded by 018 (the engine now connects to pi-agent-core; "pi-ai for non-agent model calls" stays unchanged)
- **Date**: 2026-11-09
- **Related**: 001 / design.md Section 2 / tasks.md T1, T6

> Once confirmed, the body of this record is not modified. To change the decision, write a new record and change this record's status to "Superseded by NNN".

## Background

001 decided to reuse pi as the Harness, but the pi repository consists of multiple packages, so the layer to connect to must be made explicit:

```
pi-coding-agent   built-in read/bash/edit/write, sessions, compaction, skills, AGENTS.md, extensions and hooks, MCP (pi-mcp), SDK/RPC
      ↑
pi-agent-core     generic agent loop, tool calls, event stream, state management, hooks that rewrite context
      ↑
pi-ai             unified model API
```

(Basis: each package's package.json, viewed 2026-11-09.)

In addition, the orchestration layer (ticket understanding) and the memory service (pre-filtering, recall selection) also need to call models, but only as "one request, one answer", with no need for an agent.

## Alternatives

| Option | Pros | Cons |
|---|---|---|
| A. Engine uses pi-coding-agent | The capabilities the spec depends on (extension interception, session files, compaction, skills, `resourceLoader`, MCP, `models.json`, SDK) are all at this layer | Automatically loads repository content by default, which must be turned off (handled in 008) |
| B. Engine uses pi-agent-core | Lighter, more control | Coding tools, sessions, compaction, skills and MCP would all have to be written ourselves, amounting to going back to an in-house Harness, violating 001 |
| C. Use only pi-ai | - | Even the agent loop would have to be written ourselves |

Non-agent model calls:

| Option | Notes |
|---|---|
| Write our own HTTP requests | Streaming, retries and timeouts all need handling ourselves |
| OpenAI SDK | Local inference services are OpenAI-compatible, so it can be used directly |
| **pi-ai** | The model layer pi uses internally, supports multiple vendors' models and OpenAI-compatible local services |

## How pi works

pi-coding-agent is built on pi-agent-core, and pi-agent-core is built on pi-ai; all model calls inside pi go through pi-ai.

## Decision

- The engine uses the SDK of **pi-coding-agent** (Option A).
- Non-agent model calls in the orchestration layer, memory service and elsewhere uniformly use **pi-ai**.

## Rationale

- Almost all the pi capabilities the spec depends on are at the pi-coding-agent layer; the lower-layer options amount to building the Harness ourselves.
- The whole project has only one way of calling models: model configuration, switching local inference services, and usage and cost accounting are consistent; pi-ai is already brought in with pi, adding no dependency.

## Consequences

- The orchestration layer and memory service are also affected by the pi-ai version; the version is pinned, and the impact is limited to model calls.
- T1 uses the pi-coding-agent SDK; T6 calls the local small model through pi-ai.
