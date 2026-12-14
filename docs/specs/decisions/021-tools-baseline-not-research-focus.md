# 021: Tools are implemented to the minimum acceptance requirements and are not a research focus; the server session moves to after the full tool set

- **Status**: Confirmed (2026-11-29)
- **Date**: 2026-11-29
- **Related**: tasks.md T24 (acceptance 4), T28 (acceptance 9) / design.md 3.11, 3.13 / **revises** 020 decision 3 ("after T24-2 is done, rent a server once...") and item 12 (the "core + bash only" reference group)

> Once confirmed, the body of this record is not modified. To change the decision, write a new record and change this record's status to "Superseded by NNN".

## Background

020 decision 3 set: after T24-2 (pi-agent-core + bash only) is done, rent a server once and run the hard-problem probe, the dev-v1 baseline and the noise floor with "core + bash only"; on this basis the T24 plan put gate G (failure classification and prediction registration) before the file tools, requiring each tool to be "first justified with real failures from the baseline as to whether it should be built".

During the T24-2 review on 2026-11-29, the author pointed out that doing this is meaningless:

> "It's meaningless, because previously pi- coding-agent had all of these; running SWE with only bash connected is meaningless"

> "The real differentiation and research value of this project is indeed in context management (compaction), memory, the repair loop and self-improvement. read, edit, write, search are hard requirements of acceptance 4, 'must-have' infrastructure, not research questions where 'whether to build it' needs to be justified with data. So the evaluation budget should not be spent on tools, and they should not be treated as highlights of the project."

Addition (AI): the original value of the "bash only" baseline was the comparison with pi-coding-agent (full tool set); after 020 switched the control group to Claude Code, this value disappeared. In bash-only trajectories, file reading and searching are all mixed into bash output, which differs greatly from the final version, so using it to set compaction parameters would actually introduce bias. The behavioral data needed for tool design is already in the existing trajectories run in T2 with pi's full tool set (`pi-tools-behavior.md`, the statistics of "13 real edits"), and costs nothing.

## Alternatives

| Option | Pros | Cons |
|---|---|---|
| A. Move T24-S to after T24-5, using "core + full tool set, no compaction" | One server session; the data is close to the final version and can directly set the compaction parameters (#17) and whether to keep MCP (#19); in T28 it can also serve as the "no compaction" ablation point | The server session is later than originally planned |
| B. Do not rent a server separately; leave everything to T28 | Cheapest | No data from this engine for the compaction parameters; problems surface only at the end |
| C. Run "core + bash only" as originally planned | — | See Background; meaningless |

## How pi works

Not applicable.

## Decision

The author's decision of 2026-11-29 (original text in the quote below):

1. **Order: choose A**: move T24-S to after T24-5, and run the hard-problem probe, the dev-v1 baseline and the noise floor in one go with "core + full tool set, no compaction". This record revises 020 decision 3.
2. **Probe tools**: bash, read, search, without edit / write; "files are not changed" is guaranteed by the runtime environment, the `modified` metric is recorded, and scoring looks only at the answer (the rest of the "4th approach" the author set after 020 is unchanged).
3. **Positioning of tools**: tools are implemented to the minimum requirements of acceptance 4 and are not a research focus; the research and evaluation budget is concentrated on compaction and memory.
   - Kept: path boundary and adversarial-sample tests.
   - Deleted: Stryker mutation testing; differential tests keep only the adversarial-sample part and a small number of behavioral comparisons.
   - Tool details (read's default line count, the truncation approach, search's single-line length) are decided with T2's existing trajectories, without running evaluations for them.

The author's original text: "1. Order: choose A: move T24-S to after T24-5, and run the probe, the dev-v1 baseline and the noise floor in one go with "core + full tool set, no compaction"; write 021 to supersede 020 decision 3. 2. Probe tools: bash, read, search, without edit/write; "files are not changed" is guaranteed by the environment, record the modified metric, scoring looks only at the answer. 3. Adjust the positioning of tools: tools are implemented to the minimum requirements of acceptance 4 and are not a research focus; the research and evaluation budget is concentrated on compaction and memory. Keep: path boundary and adversarial-sample tests. Delete: Stryker mutation testing; differential tests keep only the adversarial-sample part and a small number of behavioral comparisons. Tool details (read's default line count, the truncation approach, search's single-line length) are decided with T2's existing trajectories, without running evaluations for them."

## Supplementary decisions (author 2026-11-29, after reading the assessment in the appendix)

4. **Tools are implemented ourselves, not reusing pi-coding-agent's tool implementations**; 018 decision 6 and the constraint that engine-runner does not depend on pi-coding-agent are unchanged.
5. **The T28 reference group "core + bash only" is removed** (revises 020 item 12 and T28 acceptance 9): T28 has two groups, the experimental group and the control group; the plan notes "run it later if budget remains", not part of acceptance. The "no compaction" ablation point is provided by the T24-S baseline.
6. **Tool output budget analysis is added to step 3 of gate G**: by tool type, measure the share of tool output in the context and the distribution of overlong single outputs, to judge whether lowering the tool output limit saves more than masking.

The author's original text: "1. Implement ourselves, agreed. 2. Remove the "core + bash only" reference group, agreed; the plan notes "run it later if budget remains", not part of acceptance. 3. Add the tool output budget analysis to step 3 of gate G, agreed."

## Rationale

See the author's words and the addition in Background.

## Consequences

- **020**: the status line notes "decision 3 has been superseded by 021".
- **T24 plan**: T24-S moves to after T24-5 and changes to the full tool set without compaction; gate G moves to after T24-S and before T24-6, covering only compaction, MCP and the system prompt (tools do not go into prediction registration; details are set from T2's existing trajectories); T24-4/5 drop Stryker and most differential tests; in Global Constraints, "every tool or compaction design that deviates from pi's default behavior must first register a prediction" changes to apply only to compaction.
- **020**: item 12 (reference group) is revised by this record.
- **tasks.md**: T24 status note; the reference group is removed from T28 acceptance 9.
- **design.md**: the "evaluation framework" row of the module table and the reference group in 3.11.
- **Risk**: the server session is postponed, so if T24-4/5 have problems, getting the first data from this engine is delayed; tools are no longer justified one by one with data, and tool differences in the T28 report are only described, not concluded on.

## Appendix: reusing pi's tools vs implementing ourselves (AI assessment, 2026-11-29)

Basis: `docs/plans/2026-11-29-T24-analysis/pi-tools-behavior.md`, `hostile-set.md`, and `dist/core/tools/{read,edit,write,grep}.d.ts` of the installed `pi-coding-agent@1.5.1`.

**Key fact**: pi's read / edit / write / grep factories all accept `operations` injection (`ReadOperations{readFile, access, createReadStream?, …}`, `EditOperations{readFile, writeFile, access}`, `WriteOperations{writeFile, mkdir}`, `GrepOperations{isDirectory}`), and the injected functions receive the **absolute path** after pi's own resolution (expanding `~`, removing `@`, converting `file://`, Unicode spaces, NFD variants). So the path check should go inside operations, not check the parameters outside — checking outside leads to "our resolution result differs from pi's", which can be bypassed.

| | Reuse pi (check inside operations) | Implement ourselves |
|---|---|---|
| Path boundary (realpath, intermediate directory links, dangling links, nlink warning, O_NOFOLLOW + inode comparison, rename-on-write breaking hard links) | **The same** on both sides, about 60–80 lines, written in operations | About 60–80 lines, written in `roots.ts` |
| Adversarial-sample tests | The same (must run against the wrapped whole) | The same |
| search | **Must still be written ourselves**: acceptance 4 requires `Retriever { search(query): Hit[] }` with grep as the only implementation (018 decision 9); pi's grep uses rg and returns text, and `GrepOperations` has only `isDirectory`, which cannot control rg's traversal (hard links would leak) | Written ourselves |
| read with line numbers (acceptance 4) | pi has no line numbers → line numbers must be added line by line to pi's output text, avoiding the `[Showing lines …]` notice it appends, about 20 lines, depending on pi's output format | About 60 lines (line numbers, offset/limit, 2000 lines/50KB, binaries and directories, partial marking) |
| edit with exact matching only (acceptance 4, #9) | pi does fuzzy matching and it cannot be turned off → the wrapper first reads the file and counts exactly, rejecting if ≠1, about 15 lines; parameters follow pi's `edits: [{oldText,newText}]` | About 30 lines |
| write flags overwrites (acceptance 4) | pi does not distinguish create/overwrite → the wrapper does lstat first, about 10 lines | About 25 lines |
| Three states and "what is missing" (design 3.13) | Parse pi's notice text to judge partial, about 10 lines | Constructed directly |
| Specs and dependencies | Revise 018 decision 6 and the top of CLAUDE.md; engine-runner depends on pi-coding-agent again (just removed in T24-2); must first verify whether importing from the package root has side effects (reading `~/.pi`, downloading rg, etc.) | None |
| Extra behavior obtained | edit keeps CRLF/BOM, multiple edits, image reading, streaming reads of large files, macOS file name variants, per-file write locks | None (CRLF/BOM are rare on SWE-bench) |
| Total (excluding the parts that are the same on both sides) | Wrapper about 55 lines + one decision revision + verifying dependencies and import side effects | About 115 lines |

**Conclusion (AI recommendation)**: implement ourselves. Reuse saves only about 60 lines, and the security-related parts (path boundary and adversarial samples) are exactly the same on both sides; reuse would instead rely on parsing pi's output text to satisfy acceptance 4's line numbers and exact matching, and would reintroduce the runtime dependency just removed in T24-2 and revise 018. The only real benefit of reuse is edit's CRLF/BOM preservation and multiple edits, which can be added separately if T2's trajectories show they are needed.
