# 019: Cross-repo bug fixing: localize across repositories, change only one repository

- **Status**: Confirmed (2026-11-29)
- **Date**: 2026-11-29
- **Related**: proposal.md R10, R15, Section 3.2 non-goals, Section 6 "whether chat mode includes cross-repo localization" / design.md 3.16 / tasks.md T33 (new), T27 / **revises** 010 (task mode restores cross-repo localization), 018 decision 13 (one item inserted into the priorities)

> Once confirmed, the body of this record is not modified. To change the decision, write a new record and change this record's status to "Superseded by NNN".

## Background

The author on 2026-11-29: "I still want to do cross-repo bug fixing", with the reason: "in enterprises, many bugs are surely cross-repo".

The previous specs: 010 decided "cross-repo changes are not done; split them into single-repository tasks" (because multiple PRs would have to be merged or rolled back together); 018 deferred even cross-repo read-only to after the MVP, with chat mode doing only single-repository Q&A (T32). Each SWE-bench problem has only one repository, so there is no ready-made cross-repo evaluation.

## Alternatives

| Option | Pros | Cons |
|---|---|---|
| A. Cross-repo localization, change only one repository (e.g. the order service reports an error, with the root cause in a shared SDK; read both repositories, open only one PR against the SDK) | Covers "the symptom is here, the root cause is there"; the deliverable is still a single PR, which can be released and rolled back independently | Multiple repositories must be placed in the sandbox at the same time; evaluation problems must be built ourselves |
| B. Coordinated multi-repo changes (e.g. the SDK changes a signature, several callers change at the same time, and a set of PRs is merged together and rolled back together) | Delivers the complete change at once | Multi-PR orchestration, a joint verification environment, rollback semantics; independently deployed services cannot take effect simultaneously anyway |

## How pi works

pi runs in a single working directory and has no concept of multiple repositories (already recorded in 010). This project's tools are implemented by ourselves (018 decision 6), and the multi-repository boundary is implemented in the tool layer and the sandbox mounts, without touching pi's source.

## Decision

The following is the author's decision of 2026-11-29 (verbatim):

> Decision: the cross-repo capability does only A (cross-repo localization, change only one repository), scheduled after T24–T28; B is not done.
> - B's needs are handled by 010's way of splitting: change the SDK first, then change each caller in turn, with every step being an A-type task that can be released and rolled back independently (expand-contract); tasks are connected with depends_on and human confirmation gates.
> - Reasons for not doing B: independently deployed services cannot take effect simultaneously, so "merge together, roll back together" does not match reality; the joint verification environment exceeds the budget.
> - Condition for reconsidering B: confirming that the target team's multiple services are released bundled together.
> - Acceptance for A:
>   1. The second repository is mounted read-only, and write operations are limited to the target repository (enforced by the tool layer);
>   2. The patched SDK is installed into the caller's environment from a local path;
>   3. Verification = the caller's originally failing tests pass + all of the SDK's own tests pass;
>   4. The PR description states "root fix / workaround" and the evidence;
>   5. An evaluation set of about 5 problems, taken from real cases on GitHub where a downstream issue links to an upstream fix commit.

## Parts proposed by AI

On 2026-11-29 the author replied to items 1–3 (priority, where the reproduction test goes, the "no regression" judgment): "all three confirmed, change the specs per the decision". Items 4–8 were adopted together with "change the specs per the decision", without the author confirming them one by one.

1. **Priority**: "scheduled after T24–T28" is understood as being inserted between T28 and T29 in the 12.15 MVP (new task T33). Per "cut from the bottom up when behind schedule", T29–T32 are cut first.
2. **Where the reproduction test goes**: the caller repository is read-only, so the agent's reproduction test is written into the target repository (the SDK) and submitted with the PR as a regression test, reproducing the behavior the caller encountered through the SDK's public interface; the caller's existing tests are run read-only, for verification. Running tests under a read-only mount requires turning off write caches (e.g. pytest's `-p no:cacheprovider`, `PYTHONDONTWRITEBYTECODE=1`).
3. **"All of the SDK's own tests pass" is enforced as the "no regression" check of the T27 judge**: before the change, a baseline is recorded on the base commit, and it is only required that tests passing in the baseline still pass after the change (T27 acceptance 5). Otherwise, if the SDK has tests that fail before the fix, this item can never be met.
4. **The isolation between evaluation and the repair loop follows T27 acceptance 7, 8**: the downstream tests used for scoring (the caller's originally failing tests) are not given to the agent during the repair loop, and are run by the evaluation framework only after delivery; inside the loop only tests visible to the agent are used.
5. **Two layers of write permission**: read, edit, write, search only allow writing to the target repository at the tool layer (checked after resolving symlinks); bash cannot be constrained at the tool layer, and relies on the read-only mount of the caller repository as the backstop (T26's per-task container).
6. **Choosing repositories**: when the task is created, the user specifies the target repository and the read-only related repositories; dependencies are not discovered automatically; when the agent needs another repository it can only make a suggestion (following design 3.16's "widen the scope").
7. **Language**: evaluation problems are first chosen only from the Python ecosystem (installing from a local path is `pip install -e`), consistent with the existing SWE-bench-style containers and evaluation framework.
8. **Statistical power**: about 5 problems can serve only as a capability demonstration, and the report does not make comparisons of success rates (consistent with proposal S13 and 018 "Consequences").

## Rationale

See the author's words above. Addition (AI): A still delivers a single PR, compatible with T27's "submit PR" interface, human merging and the review page, without introducing multi-PR coordination; B's scenarios can be split into a chain of A-type tasks with dependencies.

## Consequences

- **010**: task mode restores cross-repo localization (read-only) and single-repository changes; cross-repo read-only for chat mode is still deferred per 018. 010's status line notes "partly revised by 019".
- **018 decision 13**: T33 is inserted into the MVP priorities after item 3 (T28); noted in 018's status line.
- **T24**: the tool boundary extends from "one workDir" to "one writable target repository + several read-only repositories". T24 is first implemented for a single repository, but the boundary check is written with two parameters, "the set of roots allowed for reading / the root allowed for writing", so T33 does not need to change the tool interface (proposed by AI).
- **T26**: the per-task container must support mounting multiple repositories, where repositories mounted read-only are not writable.
- **Evaluation set**: about 5 problems must be found ourselves on GitHub from real cases of "a downstream issue linking to an upstream fix commit", with a two-repository environment set up for each problem. This is the main workload of this item; a cost estimate is reported when T33 starts.
- **Risk**: T33 may not be done before 12.15; when cutting from the bottom up by priority, T33 comes before T29–T32.
