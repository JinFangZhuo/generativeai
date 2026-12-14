# 009: Writing and recalling long-term memory

- **Status**: Confirmed; partly revised by 018 (for the MVP form and the controlled experiment, see 018 decision 10)
- **Date**: 2026-11-08
- **Related**: proposal.md R13, S12 / design.md 3.15 / 008

> Once confirmed, the body of this record is not modified. To change the decision, write a new record and change this record's status to "Superseded by NNN".

## Background

The platform needs the agent to remember knowledge that spans tasks and is worth reusing, so that employees do not have to correct the same thing repeatedly. Unlike a single-user command-line tool, this platform is multi-user, memory can be shared, and inputs (tickets, repositories, pasted content) are untrusted; one poisoned memory can affect the whole team, so the defense cannot rely on prompts alone.

Public sources referenced: the memory mechanism in the public Claude Code documentation (`CLAUDE.md`, per-topic files with an index, background extraction), mem0 (Apache 2.0; candidates are extracted and compared with existing memories to decide add / update / delete / no change), the distinction between "instruction files" and "memory" in OpenHands and Gemini CLI, and the multi-granularity and on-demand expansion in PACE (Wei et al., ACL 2026).

## Alternatives

What to store:

| Option | Content | Problem |
|---|---|---|
| A. Store only background that cannot be derived, not fixes | Background, reasons, locations of materials, lessons, personal preferences | Needs history retrieval to cover fixes |
| B. A + methods for fixing bugs | Additionally store verified root causes and fixes | Large volume of memory, easily outdated; fixes can already be retrieved from commit history |

How it takes effect:

| Option | Problem |
|---|---|
| All take effect only after approval | Approval backlog; before approval employees still have to correct repeatedly, which cuts the core value |
| All take effect automatically | High poisoning risk |
| Differentiate by scope + proposer trials first + batch approval | Balances timeliness and safety |

## How pi works

pi has no long-term memory, only static context files (`AGENTS.md`, etc.); it does not extract lessons from tasks and has no relevance-based recall.

## Decision

- **What to store**: Option A. "Requirements" at project and team scope go to rules (008); code fixes are left to commit history retrieval (R12, provided in the first version of T7).
- **Verifiable basis**: the basis must point to a real human utterance (message ID + original-text substring check) or to execution state recorded by the platform (one failure then one success); suspected pasted content, tickets, repository content, tool output text, and PR review comments cannot serve as a basis.
- **Separate writing from taking effect**: through `memory_propose` the model can only produce candidates; after code checks, personal preferences take effect once the person confirms again with a click; project and team content is first trialed for the proposer, expanded after approval, and expires automatically if not approved within 30 days of trial; approval is handled as a batch list.
- **Experience validated by outcomes**: only pitfalls in environment, build and testing are collected; first trialed for the person, and enters project approval only after recurring across multiple sessions or being confirmed by a human.
- **Triggers**: the main agent proposes proactively; at the end of each turn, after pre-filtering by the local small model, a background task extracts (cursor stored in the database, idempotent, merged).
- **Recall**: the first version uses all titles and descriptions + `memory_expand` for on-demand expansion, injected as appended messages to protect the prompt cache; personal preferences are recalled according to the person currently sending the message, and are not injected in multi-person sessions; once a threshold is exceeded, hierarchical selection is enabled (borrowing from PACE).
- **Maintenance**: validity period, 90-day review, in-use correction; the third version adds file-change signals, periodic consolidation (producing proposals only), and PRs that promote entries to rules.
- **Implemented in three versions**, see tasks.md.

## Rationale

- Storing only background that cannot be derived keeps memory small and lowers the risk of staleness and poisoning; fixes can be looked up in commit history.
- The defenses are enforced by code (basis verification, original-text substrings, instruction filtering, permission isolation), not just on prompts.
- Having the proposer trial first avoids "having to say it again before approval"; batch approval keeps approvers from being flooded by item-by-item pushes.
- The first version's recall does not introduce vectors or small-model selection, in line with the expected scale (a few dozen entries per project per year).

## Consequences

- Depends on the retrieval service providing commit history retrieval and document comparison.
- Depends on the platform approval process and the orchestration layer's local small model.
- Must verify whether the context hook of pi extensions can only append.
- Evaluation (S12): number of repeated corrections, poisoning tests and paraphrase accuracy are done in the first version.
- Talking points for the resume: separating writing from taking effect, verifiable sources, separation of the policy / rules / memory layers (preventing the agent from being poisoned).
