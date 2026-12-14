# 010: Cross-repository access is read-only

- **Status**: Confirmed; partly revised by 018 (deferred; chat mode does a single repository first); partly revised by 019 (2026-11-29: task mode restores cross-repo localization, changing only one repository; coordinated multi-repo changes are still not done)
- **Date**: 2026-11-08
- **Related**: proposal.md R10 / design.md 3.10, 3.13, 3.16 / tasks.md T7, T10

> Once confirmed, the body of this record is not modified. To change the decision, write a new record and change this record's status to "Superseded by NNN".

## Background

In an enterprise a request often passes through multiple services, and troubleshooting requires viewing code across several repositories along the call chain. In the original design a session was bound to only one repository, which could not answer questions like "the page says insufficient stock; did the frontend decide that itself or did the inventory service return it".

## Alternatives

| Option | Scenario | Difficulty |
|---|---|---|
| A. Follow the call chain across several related repositories | Where a request passes along the way and which layer the problem may be in; deliver a call chain with code evidence | Call relationships between repositories; permissions and versions across repositories |
| B. Company-wide code search | Where all the hits are (e.g. who else uses a deprecated library) | Large scale, per-repository permissions, must state search coverage and index freshness |

Sub-choices in implementation:

| Choice | Adopted | Rationale |
|---|---|---|
| Check out everything to the sandbox vs index + on-demand reads | Index + on-demand reads; check out only when needed at runtime | Read-only Q&A does not need a full checkout, lower cost |
| Auto-discover dependencies vs user explicitly selects repositories | Explicit selection | Saves the complexity of dependency discovery; widening the scope is decided by the user, consistent with "start from the smallest scope, widening requires confirmation" |
| Cross-repository modification | Not done | Multiple PRs must be merged or rolled back together, which is hard; split into single-repository tasks |

## How pi works

pi runs in a single working directory, its built-in tools can only read and write the local file system, and it has no notion of multiple repositories or permissions.

## Decision

- The first version implements Option A, read-only, covering `code_qa` and `bug_triage`.
- The user explicitly selects repositories, and the orchestration layer checks permissions one by one; when pi needs other repositories it can only suggest, and the user adds them, with the action written to the audit log.
- The retrieval service provides MCP tools for reading files by (repository, path, version); when tests need to run, the corresponding repository is checked out then.
- In a session each repository is pinned to a branch and commit, evidence is written as "repository@commit:file:line"; when the next hop cannot be found, it is marked "verified only up to here".
- Modification tasks change only one repository at a time; multi-repository modifications are split into multiple single-repository tasks.
- Option B is decided later.

## Rationale

- A is closest to code Q&A and bug troubleshooting, has clear deliverables, and can be checked by evaluation.
- Not checking everything out and explicit repository selection keep the first version's complexity under control.
- Widening scope is decided by the user; the agent cannot widen the visible scope on its own, and even if repository content induces it, it can only form a suggestion.

## Consequences

- The session data model changes from "bound to one repository" to "bound to a set of repositories", each repository carrying branch, commit, read/write attribute, who added it and why.
- Recalling memory and injecting rules (each repository's base-branch `AGENTS.md`, with the source stated) are all done per this set of repositories.
- Call chain completeness must be evaluated, along with how often explicit repository selection interrupts troubleshooting; if interruptions are too frequent, consider auto-discovering dependencies.
