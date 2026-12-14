# Contract: Code retrieval (retrieval)

> Responsibility: the inputs and outputs of the replaceable retrieval interface `Retriever`, the three result states, and the behavior of the grep implementation. No internal implementation.

- **Provider**: `packages/engine-runner/src/retriever.ts` (the interface and its only implementation `createGrepRetriever`)
- **Callers**: the search tool (`tools.md` 1.7); later, when connecting to the company's existing large-scale code search, it becomes another implementation of `Retriever`, with the tool and callers unchanged
- **Related design**: design.md 3.13 (code retrieval, three evidence states); decisions/018 decision 9 (grep is the only MVP implementation, no framework introduced), 019 (`ToolRoots`), 021 (tools implemented to the minimum acceptance requirements); T24 plan decisions #10, #11, #18

## 1. Interface

```ts
interface Hit { path: string; line: number; text: string }
interface SearchQuery { pattern: string; path?: string; ignoreCase?: boolean; maxHits?: number }
interface SearchResult { status: ToolStatus; hits: Hit[]; missing?: string; warning?: string }
interface Retriever { search(query: SearchQuery, signal?: AbortSignal): Promise<SearchResult> }
```

| Field | Convention |
|---|---|
| `pattern` | A regular expression; the grep implementation interprets it as a POSIX extended regex (`grep -E`) |
| `path` | The directory or file to search; defaults to `ToolRoots.write`; checked with `resolveInRoots(…, "read")` from `tools.md` 1.3 (`~` and `file:` are rejected; after resolving all symlinks it must be inside some read root) |
| `ignoreCase` | Case-insensitive, default `false` |
| `maxHits` | Maximum number of hits returned, default 100 (same as pi) |
| `Hit.path` | The real path of the hit file: relative to `ToolRoots.write` when inside it (e.g. `sub/b.py`), otherwise absolute |
| `Hit.line` | 1-based line number |
| `Hit.text` | The content of the hit line; when over 500 characters, only the first 500 characters are kept, followed by ` [line cut: <total chars> chars]` |
| `status` | `complete`: all hits are in `hits` (including 0); `partial`: some are missing, and `missing` states what is missing; `failed`: the search did not complete, `hits` is empty, and `missing` states the reason |
| `missing` | For `partial`, explanations joined with `; ` (see 2.3); for `failed`, the failure reason |
| `warning` | When some hit file has `nlink > 1`, one line `[warning] <k> hit files have multiple hard links; another name may be outside the tool roots: <path>, …` (when `<k>` is 1, `1 hit file has` is written) (at most 5 paths listed; with more, it ends with `, …`); omitted otherwise |

`Retriever.search` does not throw: expected failures are all returned as `status: "failed"`.

## 2. Behavioral conventions (grep implementation `createGrepRetriever(roots)`)

### 2.1 Command and external program

- Runs `grep -r -n -H -I -E -D skip --null --exclude-dir=<name>… [-i] -- <pattern> <real path>`, not through a shell. Only options supported by both BSD grep (macOS) and GNU grep (Linux containers) are used: `-H` ensures the file name is printed even when searching a single file (GNU does not print it by default), `--null` makes file names end with NUL (so file names containing `:` are split correctly), and `-D skip` skips devices and FIFOs (BSD grep opens FIFOs while traversing and waits forever).
- Requires BSD grep or GNU grep ≥ 2.12 on PATH. BusyBox grep is not supported.
- Binary files (`-I`), devices and FIFOs are not searched; hidden files are searched as usual; `.gitignore` is not consulted.
- **Directories excluded by default** (by directory name, at any depth): `.git`, `node_modules`, `.venv`, `venv`, `__pycache__`, `.tox`, `dist`, `build`, `.mypy_cache` (author 2026-11-30). When `path` explicitly points to an excluded directory or a path inside one, it is searched as usual: names appearing among the directory names of each level of `path`'s real path relative to its read root (including the name of `path` itself; when `path` is the root itself, the root directory's name) are not excluded this time. Reason: in both greps `--exclude-dir` skips **command-line** directories whose names match (tested on 2026-11-30 on BSD 2.6.0-FreeBSD and GNU 3.8: with `--exclude-dir=build`, searching `<root>/build` gives no results).
- The regex dialect is POSIX extended regex: `\s`, `\w`, `\b` are supported by both greps; `\d` is a digit in BSD grep but matches only the letter `d` in GNU grep, so write `[0-9]`.

### 2.2 Not going out of bounds

- An explicit `path` is first checked with `resolveInRoots(…, "read")`, and what is passed to grep is the real path obtained from the check (not a symlink).
- **Symlinks are not followed during traversal**: this holds for the default of BSD grep `-r` (`-p`: follow no symlinks) and for GNU grep ≥ 2.12 `-r` (follow only symlinks on the command line); the command line has only real paths, so links in directories pointing outside the root (files or directories) are never searched. `-R`, `-S`, `-O` are not used. Tested on 2026-11-30 on macOS (`grep (BSD grep, GNU compatible) 2.6.0-FreeBSD`) and in the SWE-bench container (`grep (GNU grep) 3.7`): `link_rel.txt`, `link_abs.txt`, `link_dir` of the adversarial samples were not searched.
- **Check again after hits**: the real path is taken for each hit file; hits not inside any read root are discarded and counted, and the result is `partial` (see 2.3). This step only ensures that content outside the roots is not returned to the model; it **does not protect against races**: if `path` or an intermediate directory is replaced with a link after the check and before grep opens it, grep has already read the file outside the root. Races and grep implementations that follow links are handled by the container mounting only the repository (hostile-set.md Sections 4 and 5).
- **Hard links**: when a hit file has `nlink > 1`, it is returned as usual, and a single combined warning line is put in `warning` (#11 warns only, does not reject; of hostile-set.md's "filter or annotate", annotate is chosen).

### 2.3 Three states

| Situation | Status | `missing` |
|---|---|---|
| grep exit code 0, hits not exceeding `maxHits` | `complete` | — |
| grep exit code 1 (no hits) | `complete`, `hits` empty | — |
| Hits exceed `maxHits` (grep is ended on reading hit `maxHits + 1`) | `partial`, only the first `maxHits` kept | `showing the first <n> matches; more exist. Narrow the pattern or path, or raise maxHits` (`<n>` is the number of hits returned) |
| There are still hits when the output reaches 50KB (51200 bytes, same as read; each counted as `<real path given by grep>:<line number>: <truncated content>` plus a newline, counting only hit lines, excluding the ` [line cut: …]` suffix and the `[partial]` / `[warning]` lines) | `partial`, only the hits that fit are kept, grep is ended | `showing the first <n> matches (50KB limit); more exist. Narrow the pattern or path` |
| Some line exceeds 500 characters | `partial` | `<k> lines longer than 500 chars were cut; use read to see them in full` |
| The real path of some hit file is outside the read roots | `partial`, those hits discarded | `<k> hits outside the tool roots were left out` (`<k>` is the number of discarded hits; the author on 2026-11-30 required a count explanation, and tool text is uniformly in English) |
| Exit code ≥ 2 with some hits (some files unreadable, etc.) | `partial`, existing hits kept | `some files could not be searched: <grep's stderr>` |
| Exit code ≥ 2 with no hits (invalid regex, path does not exist, etc.) | `failed` | grep's stderr verbatim (e.g. `grep: parentheses not balanced`, `grep: <real path>: No such file or directory`) |
| Timeout: not finished in 300 seconds (same as bash's default timeout) | `failed`, grep gets `SIGKILL` | `search timed out after 300 s` |
| `path` out of bounds, `~`, `file:`, dangling link | `failed` | The rejection text from `tools.md` 1.3 |
| `signal` aborted | `failed`, grep gets `SIGKILL` | `search aborted` |
| grep cannot start | `failed` | `failed to start grep: <error>` |
| grep ended by another signal | `failed` | `grep was killed by <signal name>` |

- Multiple `partial` explanations are joined with `; ` in the order of the table above. Newlines in grep's stderr are replaced with `; `, and when over 1000 characters only the first 1000 characters are kept, followed by `…`.
- Hit order is grep's directory traversal order, unsorted (the order may differ across file systems).
- Overlong hit lines are truncated at read time: only the first 500 characters and the total character count are kept, and the rest does not enter memory.

## 3. Error and state semantics

| Situation | Returns | How the caller should handle it |
|---|---|---|
| Invalid regex, path does not exist | `failed`, `missing` is grep's original text | Fix the pattern or path; must not be treated as "no results" |
| Out of bounds | `failed`, `missing` is the rejection reason | Use a path inside the roots |
| Too many hits | `partial` | Narrow pattern / path, or raise `maxHits` |
| 0 hits | `complete`, `hits` empty | It can be concluded that there is no match within the search scope (the only things ignored are binary files, devices and FIFOs, directories excluded by default, and symlinks) |
| Timeout | `failed` | Narrow the path and retry |

## 4. Examples

```ts
await retriever.search({ pattern: "def ", path: "sub" })
// → { status: "complete", hits: [{ path: "sub/b.py", line: 1, text: "def bar():" }] }
await retriever.search({ pattern: "(" })
// → { status: "failed", hits: [], missing: "grep: parentheses not balanced" }
```

## 5. Change log

| Date | Change | Related decision | Affected callers |
|---|---|---|---|
| 2026-11-30 | Initial version: the `Retriever` interface and the grep implementation | T24-5; 018 decision 9; #10, #11, #18; 021 decision 3 | search tool (`tools.md` 1.7), T24-S evaluation |
| 2026-11-30 | Rework 1: 8 directory names such as `node_modules` excluded by default (searched as usual when `path` points to them); `-D skip`; 50KB output limit; 300-second timeout; stderr truncated to 1000 characters; discards outside the roots explained by number of hits; hard-link warnings combined into one line (`warning`); 2.2 states that the post-hit check does not protect against races | Author 2026-11-30: "go with the suggestions except for the following three points..." | search tool, T24-S evaluation |
| 2026-11-30 | Rework 2: singular hard-link warning written as `1 hit file has`; states that 50KB counts only hit lines | T24-5 rework 2 (minor issues from re-review) | search tool |
