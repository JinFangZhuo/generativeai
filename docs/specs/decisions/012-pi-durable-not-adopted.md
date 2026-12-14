# 012: pi-durable is not adopted; its design is borrowed

- **Status**: Confirmed; partly revised by 018 (the MVP is single-user; service splitting, leases, rate limiting and quotas are deferred)
- **Date**: 2026-11-08
- **Related**: proposal.md R3, S5 / design.md 3.5, 3.10 / tasks.md T3, T14

> Once confirmed, the body of this record is not modified. To change the decision, write a new record and change this record's status to "Superseded by NNN".

## Background

R3 requires that after a server crash or restart, tasks being executed can continue (S5, T14). The pi repository contains a `@earendil-works/pi-durable` package, a persistent agent harness that may overlap with this.

## Alternatives

| Option | Pros | Cons |
|---|---|---|
| A. Engine remains pi coding-agent, T14 implemented by ourselves, borrowing pi-durable's design | Stable engine; platform-layer crash recovery is the core of the author "really learning backend" | Resuming from a breakpoint inside the engine must be implemented ourselves with pi session files and platform checkpoints |
| B. Switch the engine to pi-durable | Persistence inside the engine is ready-made | Labeled experimental, "API changes without notice"; it is a separate runtime parallel to pi coding-agent, and the coding tools, extensions, context files and so on would need re-verification; overturns a lot of existing design |
| C. Later integrate as a second pi-based engine through the unified engine interface | Allows comparison | Currently unstable |

## How pi works

pi-durable (as described in its README): all changes are first committed atomically to storage and then shown; after a process crash, reopening the storage continues from the breakpoint; for tool calls being executed at crash time, only those declaring `replay: "safe"` are rerun, and the others return an `interrupted` error result; a task interrupted by crashes up to `restartLimit` (default 5) is terminated, preventing crash loops; repeated submissions with the same `requestId` return the same commit; tasks can sleep durably and wake up on time after restart; read-only opening is supported; tasks and stages carry telemetry. pi coding-agent currently does not depend on pi-durable.

## Decision

Adopt Option A, and keep Option C as a later option:

- T14 is implemented by this project (API and worker split, task leases, checkpoints, Redis rate limiting and quotas).
- Three points are borrowed:
  1. The tool risk level table adds "whether it can be safely rerun": read-only tools are rerun directly after a crash, while those with side effects return an "interrupted" error and are not rerun automatically.
  2. Crash loop protection: when the same task has been interrupted by crashes up to the limit (default 5 times), it is terminated and reported.
  3. Waiting and expiry use durable timed wake-ups, handled by the scheduler when due.
- **Trigger for reassessment**: pi-durable leaves its experimental state, or pi coding-agent is rebuilt on top of it. At that point, integrate it as a second pi-based engine through the unified engine interface and compare.

## Rationale

- pi-durable only solves persistence inside the engine; the platform layer (multi-worker claiming, leases, rate limiting and quotas) must still be built by ourselves, so switching engines would not save the main work of T14.
- An API of experimental nature is unsuitable as the product's default engine.
- Several of its designs (safe-rerun declaration, crash loop protection, durable wake-up) fill gaps in our original design.

## Consequences

- T3's tool risk level table must declare "whether it can be safely rerun".
- T14 adds acceptance criteria for crash loop protection and durable wake-up.
- In interviews one can explain clearly the difference between engine-layer persistence and platform-layer crash recovery, and why the design was borrowed rather than adopted.
