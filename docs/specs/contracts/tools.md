# Contract: Engine tools (tools)

> Responsibility: the names, parameters, limits, three result states and risks of the tools the runner hands to pi-agent-core. No internal implementation.

- **Provider**: `packages/engine-runner/src/tools/` (`result.ts`, `roots.ts`, `bash.ts`, `read.ts`, `edit.ts`, `write.ts`, `search.ts`); the tool list `TOOL_NAMES` is in `core-agent.ts`; search goes through `Retriever` (`retrieval.md`)
- **Callers**: pi-agent-core's execution loop (tool calls initiated by the model); the runner startup parameter `--tools` (see activated tools in `engine.md`); caller interception (the `toolName` / `input` in `intercept_request` are the tool names and parameters in this document)
- **Related design**: design.md 3.13 (three tool result states); decisions/019 (tool boundary `ToolRoots`), 021 (tools implemented to the minimum acceptance requirements); T24 plan decisions #9, #10, #11, #12, #18, #24, #25

## 1. Interface

### 1.1 Common conventions

- `ToolRoots = { read: string[]; write: string }`: the repository root directories the tools can read and the single writable root directory (019). `read` includes `write`.
- Three result states `ToolStatus = "complete" | "partial" | "failed"`:
  - `complete`: the result is complete.
  - `partial`: the result was truncated or is missing a part; the **first line** of the text is `[partial] <what is missing>`, without exception (the hard-link warning comes after it, see 1.3).
  - `failed`: the tool ended with an error (core's convention is to throw an exception); the model receives a tool result with `isError: true`, and the text states the reason.
- The `details.status` of a successful result is `complete` or `partial`; a failed result has no `details.status` (core generates the result from the exception text).
- Tool list `TOOL_NAMES`: from T24-5 on, `["read", "edit", "write", "bash", "search"]` (#18).

### 1.2 bash

| Item | Convention |
|---|---|
| Name | `bash` |
| Description given to the model | `Run a command with bash -c in <ToolRoots.write>. stdout and stderr are merged; output longer than 30000 characters keeps only the tail. The last line is the exit code, or why the command was stopped.` |
| Parameters | `command: string` (required); `timeoutSec?: integer`, 1 ≤ value ≤ 1200, default 300 (#25). If not satisfied, core's parameter validation rejects it and the command is not executed |
| Execution | `bash -c <command>`, working directory `ToolRoots.write`, empty stdin; the child process forms its own process group |
| Environment variables | Inherits the runner process's environment, but removes variables whose names match `/KEY\|TOKEN\|SECRET\|PASSWORD\|CREDENTIAL/i`; no allowlist (#24) |
| Output | stdout and stderr merged in arrival order; when over 30000 characters only the last 30000 characters are kept, with the first line `[partial] output truncated: showing last 30000 of N chars; re-run with head/tail/grep to see the rest` (N is the total number of characters); the full text is not saved (#12); last line `exit code: <n>` |
| Success | Exit code 0: `complete` (`partial` when truncated) |
| Failure | Non-zero exit code: returned as `failed`, the text still carries the output and the `exit code: <n>` last line; when ended by a signal the last line is `exit code: <signal name>` |
| Timeout | On expiry `SIGKILL` is sent to the entire process group, returned as `failed`, last line `timed out after <seconds> s; process group killed` |
| Abort | When the run is aborted (cancellation, cleanup), `SIGKILL` is likewise sent to the entire process group, returned as `failed`, last line `aborted; process group killed` |
| Background processes | After the command ends normally, child processes left in the background (`&`) are not ended at first; **when the run ends** (natural completion, failure, cancellation, runner cleanup) the runner sends `SIGKILL` to every process group that bash started during this run, executed after aborting the agent and before waiting for it to stop (hence before the terminal event, and unaffected by a wait timeout); if one group fails, the rest are still attempted; a group that no longer exists (ESRCH) or whose members are all zombie processes (macOS returns EPERM) is treated as ended (author 2026-11-29: "when the run ends, kill bash's entire process group"; rework 2). When the runner is force-killed they may be left behind, and are reclaimed by the container as a whole |
| Risk | **High**: can execute arbitrary commands, and can read and write any path outside `ToolRoots` |
| Visibility | What bash can see can only be limited by the container; `ToolRoots` cannot constrain it (hostile-set.md Section 5) |
| Replay | `replay: "never"`: must not be replayed when resuming a session |

### 1.3 Path boundary (shared by read / edit / write, `resolveInRoots`; #10, #11)

| Item | Convention |
|---|---|
| Resolution | Relative paths are resolved against `ToolRoots.write`; absolute paths are used as-is (absolute paths inside a root such as `/testbed/...` work); lexical normalization is done first (`a/../../x` is judged by the normalized result) |
| Not supported / not expanded | Paths starting with `~` and `file:` URLs (case-insensitive) are rejected directly, not expanded; paths starting with `@` are ordinary relative paths (e.g. `@types/x`), and the `@` is not removed; `$VAR` is not expanded and is treated literally (#10; for the author's 2026-11-30 revision see the change log) |
| Symlinks | Judged after resolving all symlinks (including intermediate directories); allowed as long as the real path is inside a root (links inside a root pointing inside a root work); when the path does not exist (write creating a new file), the real path of the deepest existing ancestor is taken and the remaining parts appended; **dangling links** (the link exists, the target does not) are always rejected |
| Read / write | The real path for read must be inside some `ToolRoots.read`; for edit / write it must be inside `ToolRoots.write`; the roots themselves are also first resolved to real paths (macOS `/var` → `/private/var`) |
| Rejection text | Starting with `~`: `paths starting with ~ are not supported; use a path inside <ToolRoots.write>: <path>`; `file:` URL: `file: URLs are not supported; use a path inside <ToolRoots.write>: <path>`; `path is outside the <read\|write> roots: <path>`; lexically inside the root but outside after resolving links: `path is outside the <read\|write> roots after resolving symbolic links: <path>`; write landing in a read-only root: `path is in a read-only root: <path>`; dangling link: `path is a symbolic link whose target does not exist: <path>`; other system errors during resolution (link loop `ELOOP`, no permission `EACCES`, path containing a NUL byte, etc.): `cannot resolve <path>: <error code>`. `<path>` is the string as passed in by the model |
| Opening | Opened by the real path obtained from the check with `O_NOFOLLOW`: if the last component is replaced with a link after the check, the open fails and `failed` is returned with `path changed to a symbolic link while being opened: <path>`; other open errors are `cannot open <path>: <error code>`. Files over 64MB (67108864 bytes) are not read, and `failed` is returned with `<path> is <n> bytes, over the 64MB limit; use bash head or sed to look at parts of it` (applies to both read and edit). The race of an intermediate directory being replaced with a link between the check and the open cannot be eliminated at the tool layer, and relies on the container (hostile-set.md Sections 4 and 5) |
| Writing to disk | edit / write always use "temporary file in the same directory + `rename`": the temporary file name is `.fp-<8 hex digits>`, opened with `wx` (exclusive create), retrying with another name on a name clash (at most 5 times); on failure only the temporary file created this time is deleted. rename replaces the directory entry itself, does not follow links, and does not alter the inode at the other end of a hard link; when overwriting, the original file's permission bits are kept. A write failure is `cannot write <path>: <error code>`. **Known limitations**: rename does not look at the target file's own permission bits, so read-only (e.g. 0444) files are also overwritten (a writable directory is enough); if the process crashes halfway through writing, a `.fp-*` temporary file may be left behind |
| Hard links | Warn only, do not reject (#11). When a file opened by read has `nlink > 1`, the result has a line `[warning] <path> has <n> hard links; another name may be outside the tool roots` (first line; second line when there is `[partial]`); when a file overwritten by edit / write has `nlink > 1`, the first line is `[warning] <path> had <n> hard links; it was replaced with a new file, so the other links keep the old content` |

### 1.4 read

| Item | Convention |
|---|---|
| Name | `read` |
| Description given to the model | `Read a text file. Output lines are numbered like cat -n. Shows at most 2000 lines or 50KB starting at offset (1-based); lines longer than 2000 characters are cut. A first line starting with [partial] says what was left out and how to continue. Paths are relative to <ToolRoots.write> or absolute inside the repository roots; paths starting with ~ and file: URLs are rejected, environment variables are not expanded.` |
| Parameters | `path: string` (required); `offset?: integer ≥ 1` (1-based, default 1); `limit?: integer ≥ 1` (maximum number of lines shown) |
| Output | Each line is `<line number right-aligned to 6 places>\t<content>` (e.g. `     3\tx = 1`); line numbers are the real line numbers in the file; a file ending with a newline is not counted as having an extra line (N is the actual number of lines, not keeping pi's off-by-one extra line) |
| Limits | At most 2000 lines or 50KB of content at a time (51200 bytes, counted as the original bytes plus the newlines between lines, excluding line numbers), whichever comes first; same as pi (the 25 reads in the existing T2 trajectories never hit the limits, so they are kept; 021 decision 3) |
| Long lines | Lines over 2000 characters show only the first 2000 characters, with ` [line cut: <total chars> chars]` appended at the end of the line |
| partial | `partial` when the requested range was not fully shown due to the limits, or some long line was cut; the first line is `[partial] ` followed by explanations joined with `; `: `showing lines <s>-<e> of <N>; continue with offset=<e+1>` (when the byte limit comes first, `showing lines <s>-<e> of <N> (50KB limit); continue with offset=<e+1>`), `<k> lines longer than 2000 chars were cut` |
| limit reached first | When the model's `limit` is used up before the end of the file, the result is still `complete`, with the last line `[<N-e> more lines; continue with offset=<e+1>]` added |
| Empty file | `complete`, text `(empty file)` |
| Failure | File does not exist: `file not found: <path>`; is a directory: `<path> is a directory; use bash ls to list it`; NUL in the first 8000 bytes is treated as binary: `<path> is a binary file; not shown`; offset past the end of file: `offset <o> is beyond end of file (<N> lines)`; not a regular file (FIFO, device, etc.): `<path> is not a regular file`; out of bounds see 1.3 |
| Risk | Low: only reads files inside `ToolRoots.read` |
| Replay | `replay: "safe"` |

### 1.5 edit

| Item | Convention |
|---|---|
| Name | `edit` |
| Description given to the model | `Replace exactly one occurrence of oldText with newText in a file. oldText must match the file exactly, including whitespace and indentation; if it matches 0 times or more than once, the file is not changed and the error says how many matches were found. Paths are relative to <ToolRoots.write> or absolute inside the repository roots; paths starting with ~ and file: URLs are rejected, environment variables are not expanded.` |
| Parameters | `path: string`, `oldText: string`, `newText: string` (all required) |
| Matching | Exact matching only, no fuzzy matching (no stripping of trailing whitespace, no curly-quote conversion, no normalization of CRLF / BOM) (#9); counted by non-overlapping occurrences |
| Success | Exactly 1 match: after replacement written to disk per 1.3, `complete`, text `replaced 1 match in <path> (line <line number>)` (the line number is where the match starts) |
| Failure (file unchanged byte for byte) | `oldText` empty: `oldText must not be empty`; 0 matches: `0 matches for oldText in <path>; file unchanged. oldText must match the file exactly, including whitespace and indentation`; ≥ 2 matches: `<n> matches for oldText in <path>; file unchanged. Add surrounding lines to oldText so that it matches exactly once`; file does not exist: `file not found: <path>`; not valid UTF-8: `<path> is not valid UTF-8; edit it with bash` (writing it back would corrupt the remaining bytes); out of bounds see 1.3 |
| Risk | Medium: only changes files inside `ToolRoots.write` |
| Replay | `replay: "never"` |

### 1.6 write

| Item | Convention |
|---|---|
| Name | `write` |
| Description given to the model | `Write content to a file, creating missing parent directories. An existing file is overwritten and the result says so. Paths are relative to <ToolRoots.write> or absolute inside the repository roots; paths starting with ~ and file: URLs are rejected, environment variables are not expanded.` |
| Parameters | `path: string`, `content: string` (both required) |
| Success | Written to disk per 1.3, `complete`; new file: `created <path> (<bytes> bytes)`; overwrite: `overwrote existing file (<old bytes> bytes): <path> (<new bytes> bytes)` |
| Failure | Target is a directory: `<path> is a directory`; read-only root and out of bounds see 1.3 |
| Risk | Medium: only writes files inside `ToolRoots.write` |
| Replay | `replay: "never"` |

### 1.7 search

| Item | Convention |
|---|---|
| Name | `search` |
| Description given to the model | `Search file contents with a regular expression (POSIX extended, like grep -E: use [0-9], not \d). path is a directory or file to search (default: the working directory). Each hit is shown as path:line: text. Shows at most maxHits hits (default 100) or 50KB; lines longer than 500 characters are cut. Binary files, devices and directories named .git, node_modules, .venv, venv, __pycache__, .tox, dist, build or .mypy_cache are skipped unless path points into them; symbolic links inside directories are not followed. A first line starting with [partial] says what was left out. Paths are relative to the working directory or absolute inside the repository roots; paths starting with ~ and file: URLs are rejected, environment variables are not expanded.` |
| Parameters | `pattern: string` (required); `path?: string`; `ignoreCase?: boolean`; `maxHits?: integer ≥ 1` (default 100). There are no `glob`, `literal`, `context`, `limit` as in pi grep: extra parameters are rejected by core's parameter validation and the tool is not executed |
| Execution | Through `Retriever.search` (`retrieval.md`); the only MVP implementation is grep (018 decision 9); for the boundary, traversal and three states see `retrieval.md` Section 2 |
| Output | One line per hit, `<path>:<line number>: <content>` (same as pi); `<path>` is relative to `ToolRoots.write` when inside it, otherwise absolute; when some hit files have multiple hard links, one line `[warning] <k> hit files have multiple hard links; another name may be outside the tool roots: <path>, …` (singular is `1 hit file has`; `retrieval.md` 1), placed after `[partial]` and before the hits |
| Success | With hits: `complete`; without hits: `complete`, text `No matches found` (same as pi) |
| partial | First line `[partial] <Retriever's missing>`: exceeding `maxHits` or 50KB, some line cut, some hits outside the roots discarded, some files unreadable (`retrieval.md` 2.3) |
| Failure | `failed`, the text is `Retriever`'s `missing`: grep's stderr verbatim (invalid regex, path does not exist), out-of-bounds rejection (1.3), `search aborted`, `search timed out after 300 s` |
| Risk | Low: only reads files inside `ToolRoots.read` |
| Replay | `replay: "safe"` |

## 2. Behavioral conventions

- All tool calls first go through caller interception (`engine.md` 2.2); when interception rejects, the tool is not executed and the model receives the rejection reason.
- Tools read and write only inside `ToolRoots` (except bash, see visibility in 1.2).
- The tool result text must let the model know whether it is complete, what is missing, and the failure reason; `partial` is written only on the first line of the text, with no separate field.

## 3. Error and state semantics

| Situation | What is returned or thrown | How the caller should handle it |
|---|---|---|
| Invalid parameters (missing `command`, `timeoutSec` out of range) | core parameter validation fails, `isError: true`, the command is not executed | The model corrects the parameters itself |
| Non-zero exit code | `failed`, the text contains the output and `exit code: <n>` | The model reads the output and decides the next step |
| Timeout / abort | `failed`, the process group has been sent `SIGKILL` | On timeout, retry with a larger `timeoutSec` (upper bound 1200) |
| Output too long | `partial`, the first line explains the truncation | Re-run with `head`/`tail`/`grep` |
| `bash` cannot start | `failed`, the text is the startup error | A deployment problem; handle as a tool failure |
| File tool path out of bounds, read-only root, dangling link | `failed`, the text explains the reason (1.3) | Use a path inside the roots |
| edit with 0 or multiple matches | `failed`, file unchanged, the text states the number of matches | read again, then give an `oldText` that matches verbatim and uniquely |
| read exceeds the limits or has long lines | `partial`, the first line explains what is missing and how to continue | Continue reading with the suggested `offset` |
| Hard links | Executed as usual, with a first-line warning (1.3) | Note that the content may come from outside the roots |
| search with invalid regex, path does not exist | `failed`, the text is grep's error | Fix pattern / path; must not be treated as "no results" |
| search hits exceed `maxHits` | `partial`, the first line says there are more | Narrow pattern / path, or raise `maxHits` |

## 4. Examples

Normal:

```json
{"command": "ls"}
→ {"content":[{"type":"text","text":"README.md\nsrc\nexit code: 0"}],"details":{"status":"complete","exitCode":0}}
```

Error (non-zero exit code, `isError: true`):

```json
{"command": "cat missing.txt"}
→ "cat: missing.txt: No such file or directory\nexit code: 1"
```

## 5. Change log

| Date | Change | Related decision | Affected callers |
|---|---|---|---|
| 2026-11-29 | Initial version: common conventions (`ToolRoots`, three states) and bash | T24-2; #12, #24, #25 (author 2026-11-29: "go with your suggestions for all the T24-2 items") | engine-runner, T24-4/5 (adding tools), T24-S evaluation |
| 2026-11-29 | bash: when the run ends, all process groups started during this run are ended (including commands that exited normally but left background child processes); the last-line note in the tool description changed to "the exit code, or why the command was stopped" | Author 2026-11-29 (T24-2 rework 1) | engine-runner, T24-S evaluation |
| 2026-11-30 | Added read / edit / write (1.4–1.6) and the path boundary (1.3); `TOOL_NAMES` changed to `read, edit, write, bash` | T24-4; #9, #10, #11, #18 (author 2026-11-30: "go with all the suggestions"); 021 decision 3 | engine-runner, caller interception (new tool names), T24-5, T24-S evaluation |
| 2026-11-30 | Paths: those starting with `~` and `file:` URLs are now rejected directly, those starting with `@` are treated as ordinary relative paths; `[partial]` is always on the first line, with the hard-link warning after it; temporary files renamed `.fp-<8 hex digits>`, with retry on name clash; 64MB limit; system errors unified as `cannot resolve/open/write <path>: <error code>`; the two known limitations of rename are stated | T24-4 rework 1; author 2026-11-30: "go with the suggestions except for the following two points: 1. Item 1: reject paths starting with `~` and `file://`; treat paths starting with `@` as ordinary relative paths... 2. Item 5, temporary files: change to a short name of 'fixed prefix + random suffix'..." | engine-runner, T24-S evaluation |
| 2026-11-30 | Added search (1.7, through `Retriever` in `retrieval.md`); `TOOL_NAMES` changed to `read, edit, write, bash, search` | T24-5; 018 decision 9; #11, #18; 021 decision 3 | engine-runner, caller interception (new tool names), T24-S evaluation |
| 2026-11-30 | search rework 1: the description states the directories excluded by default and the 50KB limit; hard-link warnings combined into one line; timeout (`retrieval.md` change log) | Author 2026-11-30: "go with the suggestions except for the following three points..." | engine-runner, T24-S evaluation |
