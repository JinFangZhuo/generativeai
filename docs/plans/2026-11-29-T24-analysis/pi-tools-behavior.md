# Exact Behavior of the Built-in Tools of pi-coding-agent 1.5.1

Source root: `node_modules/.pnpm/@earendil-works+pi-coding-agent@1.5.1_*/node_modules/@earendil-works/pi-coding-agent/dist/`; paths below are relative to it; `tools/` = `core/tools/`.
"Measured" means `tests/fixtures/tool-diff/pi-reference.jsonl` / `pi-hostile.jsonl` produced by `run-pi-reference.ts` (scripts in `scripts/t24-analysis/`).

## 0. Common parts

| Item | Behavior | Source |
|---|---|---|
| Default limits | `DEFAULT_MAX_LINES = 2000`, `DEFAULT_MAX_BYTES = 50*1024`, grep per line `GREP_MAX_LINE_LENGTH = 500` characters | tools/truncate.js:10-12 |
| Head truncation | `truncateHead`: whichever of the two limits comes first; never returns half a line; if the first line already exceeds the bytes, returns empty content and sets `firstLineExceedsLimit` | tools/truncate.js:44-116 |
| Tail truncation | `truncateTail` (used by bash): collects from the tail backward; returns half a line (`lastLinePartial`) only when the last line itself exceeds the bytes | tools/truncate.js:123-187 |
| Size format | `<1024` → `NB`, otherwise `N.NKB` / `N.NMB` (e.g. `50.0KB`) | tools/truncate.js:26-36 |
| Path resolution | `resolveToCwd`: `~` and `~/` expanded with `os.homedir()`; `file://` URLs converted to paths; a leading `@` stripped; Unicode spaces changed to ordinary spaces; absolute paths kept as is, relative paths joined to cwd. **`$VAR` not expanded** | tools/path-utils.js:42-44; utils/paths.js:100-127 |
| Path variants when reading | When read cannot find a file, it retries in turn: the ` AM.`/` PM.` narrow-space variant of macOS screenshot names, the NFD variant, the variant replacing `'` with `’`, and NFD combined with curly quotes | tools/path-utils.js:72-98 |
| **workDir boundary** | **None**. Under tools/, apart from file-mutation-queue using realpath to compute the lock key, there is no `isPathWithin`, `realpath` check, `O_NOFOLLOW` or `lstat`. `../`, absolute paths, symlinks, `~`, `file://` all give direct access | `grep -n "isPathWithin\|realpath\|O_NOFOLLOW\|lstat" tools/*.js`; measurements in hostile-set.md §3 |
| How errors reach the model | When a tool throws, pi-agent-core wraps `error.message` as is into a text result with `isError:true`; on parameter validation failure it outputs `Validation failed for tool "<name>":\n  - <field>: missing\n\nReceived arguments:\n{…}` | pi-agent-core dist/agent-loop.js:538-545 (prepare phase), 588-600 (execute phase); validation in pi-ai dist/utils/validation.js |
| Argument preprocessing | Each tool can run `prepareArguments` before validation (currently only edit uses it) | pi-agent-core dist/agent-loop.js:474-486 |

## 1. read

| Item | Behavior | Source |
|---|---|---|
| Parameters | `path` (required), `offset` (1-based, optional), `limit` (optional) | tools/read.js:11-15 |
| Output format | **No line numbers**, text output as is (read results in the corpus also have no line numbers) | tools/read.js:279-281 |
| offset | `offset ? max(0, offset-1) : 0`, so `offset=0` is equivalent to 1 | tools/read.js:238 |
| offset out of range | Throws `Offset ${offset} is beyond end of file (${totalFileLines} lines total)` | tools/read.js:246-248 |
| Line count quirk | `totalFileLines = number of newlines + 1`, so a file ending in a newline is counted one line too many: the 6-line audit.py reports `(7 lines total)`, a 3000-line file reports `of 3001`, while `details.truncation.totalLines` is 3000 | tools/read.js:171; measured read-offset-beyond-eof, read-trunc-lines |
| Truncation (lines) | `\n\n[Showing lines {s}-{e} of {total}. Use offset={e+1} to continue.]` | tools/read.js:263-264 |
| Truncation (bytes) | `\n\n[Showing lines {s}-{e} of {total} (50.0KB limit). Use offset={e+1} to continue.]` | tools/read.js:266-267 |
| First line over 50KB | Outputs only `[Line {n} is {size}, exceeds 50.0KB limit. Use bash: sed -n '{n}p' {path} \| head -c 51200]`, isError=false | tools/read.js:252-256 |
| User limit stops early | `\n\n[{remaining} more lines in file. Use offset={next} to continue.]` | tools/read.js:271-275 |
| File does not exist | The raw fs error: `ENOENT: no such file or directory, access '<absolute path>'` (exposes the absolute path) | tools/read.js:204; measured read-missing |
| Images | Detects jpg/png/gif/webp/bmp by file header, returned as an image block, optionally resized | tools/read.js:207-235 |
| Large files | Streaming read, keeping only the lines that can be displayed, so memory does not grow with the file | tools/read.js:84-172 |

## 2. edit

| Item | Behavior | Source |
|---|---|---|
| Parameters | `path`, `edits: [{oldText, newText}]` (at least 1) | tools/edit.js:10-21, 72-77 |
| Legacy parameter compatibility | When `edits` is a JSON string it is parsed first; a single object is wrapped in an array; top-level `oldText`+`newText` are merged into edits. **newText alone is not compatible** and fails validation (all 3 isError cases in the corpus are this kind) | tools/edit.js:41-71; measured edit-legacy-newtext-only, edit-edits-as-json-string |
| Preprocessing | Strips the BOM, normalizes CRLF/CR to LF before matching; on write-back unchanged lines keep their original line endings, and new text follows the line-ending style of the line it is in | tools/edit.js:117-126; tools/edit-diff.js:9-11, 18-67; measured edit-crlf still writes back `\r\n` |
| Matching rules | Exact `indexOf` first; if not found, **fuzzy matching**: NFKC, strip trailing whitespace on each line, curly single/double quotes → ASCII, various dashes/minus signs → `-`, special spaces → ordinary spaces | tools/edit-diff.js:75-94, 184-219 |
| Write-back after fuzzy matching | As soon as one edit uses fuzzy matching, all edits are located on the normalized text; changed lines are **rewritten with the normalized text** (e.g. trailing whitespace removed, curly quotes straightened), and other lines stay as they were | tools/edit-diff.js:149-177, 268-301; measured edit-fuzzy-trailing-ws (`x = 1   ` → `x = 10`), edit-fuzzy-smart-quote |
| Uniqueness | **Counting uses the fuzzy-normalized text**: even after an exact match, it is rejected if it occurs >1 times after normalization | tools/edit-diff.js:220-224, 278-281 |
| Error text (single edit) | Not found: `Could not find the exact text in {path}. The old text must match exactly including all whitespace and newlines.`; duplicate: `Found {n} occurrences of the text in {path}. The text must be unique. Please provide more context to make it unique.`; empty oldText: `oldText must not be empty in {path}.`; no change: `No changes made to {path}. The replacement produced identical content. This might indicate an issue with special characters or the text not existing as expected.` | tools/edit-diff.js:225-248 |
| Error text (multiple edits) | `Could not find edits[{i}] in {path}. …`, `Found {n} occurrences of edits[{i}] in {path}. …`, `edits[{i}].oldText must not be empty…`, overlap: `edits[{a}] and edits[{b}] overlap in {path}. Merge them into one edit or target disjoint regions.` | tools/edit-diff.js:225-247, 289-296 |
| File not readable/writable | `Could not edit file: {path}. Error code: {code}.` (access check R_OK\|W_OK) | tools/edit.js:104-111 |
| Success text | `Successfully replaced {N} block(s) in {path}.` (path is the string passed in by the model, as is); details carry `diff`, `patch`, `firstChangedLine` | tools/edit.js:129-137 |
| Concurrency | Locked by realpath; changes to the same file are serialized | tools/file-mutation-queue.js:12-30 |

## 3. write

| Item | Behavior | Source |
|---|---|---|
| Parameters | `path`, `content` | tools/write.js:8-11 |
| Behavior | `mkdir -p` the parent directory, then `fs.writeFile` (follows symlinks, writes in place, does not change the inode, so the other end of a hard link changes too) | tools/write.js:43-47; measured write-symlink changed both outside/secret.txt and hard_secret.txt |
| Success text | `Successfully wrote to {path}`; no custom error text (fs errors used directly) | tools/write.js:49-52 |

## 4. bash

| Item | Behavior | Source |
|---|---|---|
| Parameters | `command`, `timeout` (in seconds, optional, **no default timeout**; must be a positive finite number, maximum about 2147483 seconds) | tools/bash.js:12-31 |
| Process | `/bin/bash -c <command>` (if not found, bash from PATH, otherwise `sh`); `detached` process group, the whole process tree is killed on timeout or abort; stdin ignored | tools/bash.js:75-81, 96-111; utils/shell.js:111-119 |
| Environment variables | **Inherits `process.env` in full**, then prepends `~/.pi/agent/bin` to PATH; with ctx it also adds `PI_SESSION_ID/PI_SESSION_FILE/PI_PROVIDER/PI_MODEL/PI_REASONING_LEVEL` | utils/shell.js:147-158; tools/bash.js:159-181; measured bash-env-secret read the fake secret |
| Output | stdout and stderr merged in order of arrival (order not fixed: measured `boom\nout`) | tools/bash.js:113-114 |
| Truncation | Keeps the **tail** 2000 lines / 50KB. Lines: `\n\n[Showing lines {s}-{e} of {total}. Full output: {path}]`; bytes: `\n\n[Showing lines {s}-{e} of {total} (50.0KB limit). Full output: {path}]`; last line itself too long: `\n\n[Showing last {size} of line {e} (line is {size}). Full output: {path}]` | tools/bash.js:257-277 |
| Full-text temporary file | When over the limit, written to `os.tmpdir()/pi-bash-<16 hex digits>.log`, mode 0600, opened with `wx` (does not follow a pre-placed link). **This file is outside workDir** | tools/output-accumulator.js:198-201; utils/output-files.js:13-28 |
| Nonzero exit | `isError:true`, with `\n\nCommand exited with code {N}` appended to the text | tools/bash.js:325-331 |
| Timeout | Throws `{existing output}\n\nCommand timed out after {T} seconds`; if the shell has already exited and only background processes still hold the pipe, it appends `. The shell exited with code {c} after {s} seconds, but background processes it started kept writing output until the timeout.` | tools/bash.js:297-305 |
| Abort / no exit code / no output | `Command aborted`; `Command terminated without an exit code`; `(no output)` | tools/bash.js:257, 294-296, 311-313 |
| Working directory does not exist | `Working directory does not exist: {cwd}\nCannot execute bash commands.` | tools/bash.js:68-73 |
| cwd restriction | Only sets cwd to workDir; `cd /` and `cat ../x` in commands are unrestricted | measured bash-cd-root, bash-cat-dotdot |

## 5. grep (corresponding to our search)

| Item | Behavior | Source |
|---|---|---|
| Implementation | **ripgrep** (`ensureTool("rg")`: first looks for `~/.pi/agent/bin/rg`, then PATH; if neither, **downloads from the network**, and in offline mode errors with `ripgrep (rg) is not available and could not be downloaded`) | tools/grep.js:61-65; utils/tools-manager.js:63-78, 288-318 |
| Parameters | `pattern`, `path` (default `.`), `glob`, `ignoreCase`, `literal`, `context`, `limit` (default 100) | tools/grep.js:11-21, 26 |
| rg arguments | `--no-config --json --line-number --color=never --hidden`, plus as needed `--ignore-case`, `--fixed-strings`, `--glob` (leading `./` stripped), `--context N`; when searching a directory, that directory is the cwd and `.` is searched | tools/grep.js:90-108 |
| Traversal | Respects .gitignore, includes hidden files (`--hidden`); **does not follow symlinks** during directory traversal (rg's default), but follows `path` itself when it is a symlink | measured grep-default-cwd (no link_*, but hard_secret.txt present), grep-symlink-dir |
| Line format | Matching line: `{relpath}:{line}: {text}`; context line: `{relpath}-{line}- {text}`; when `path` is a file only the basename is shown | tools/grep.js:79-87, 157-159 |
| Truncation | Match count reaches the limit: `{N} matches limit reached. Use limit={2N} for more, or refine pattern`; bytes: `50.0KB limit reached`; a line over 500 characters: `... [truncated]` appended after that line, with the closing hint `Some lines truncated to 500 chars. Use read tool to see full lines`. Multiple hints joined with `. `, placed inside `\n\n[…]` | tools/grep.js:232-247; tools/truncate.js:209-214 |
| No match / path does not exist / rg error | `No matches found` (isError=false); `Path not found: {absPath}`; rg's stderr or `ripgrep exited with code {c}` | tools/grep.js:69-75, 216-223 |

## 6. find / ls (not among our 5 tools; find appears 5 times in the corpus)

- find: uses **fd** (not installed on this machine; pi tries to download it), default 1000 results, hints `{N} results limit reached`, `No files found matching pattern`. tools/find.js:29, 91, 107, 124-130
- ls: default 500 entries, `(empty directory)`, `{N} entries limit reached. Use limit={2N} for more`. tools/ls.js:16, 88, 99

## 7. Package root exports ("fallback feasibility")

The `exports` in `package.json` has only `"."` and `"./rpc-entry"`, so bare-specifier imports of deep paths are blocked by exports. Exports of the package root `dist/index.d.ts` (checked at runtime with `check-exports.ts`):

- Tool factories (index.d.ts:20, from core/sdk): `createReadTool`, `createEditTool`, `createWriteTool`, `createBashTool`, `createGrepTool`, `createFindTool`, `createLsTool`, `createPowerShellTool`, `createCodingTools` (read/bash/edit/write), `createReadOnlyTools` (read/grep/find/ls). The signature is uniformly `(cwd: string, options?: XxxToolOptions) => TypeBoxAgentTool<schema>` (tools/read.d.ts:61 etc.). The returned object carries `name,label,description,parameters,outputSchema,constrainedSampling,prepareArguments,executionMode,execute`. `createAllTools` is **not** exported from the package root.
- Definition forms (index.d.ts:26): `createReadToolDefinition` … `createGrepToolDefinition`, `createLocalBashOperations`, `truncateHead/Tail/Line`, `DEFAULT_MAX_LINES/BYTES`, `formatSize`, `withFileMutationQueue`. Each Options supports injecting `operations` (file system operations for read/edit/write/grep, `exec` for bash); bash also has `spawnHook` (can change command/cwd/env), `commandPrefix`, `exposeSessionEnvironment`. tools/bash.d.ts:70-81
- Compaction (index.d.ts:6): exports `compact`, `shouldCompact`, `findCutPoint`, `findTurnStartIndex`, `estimateTokens`, `calculateContextTokens`, `generateSummary`, `generateSummaryWithUsage`, `serializeConversation`, `DEFAULT_COMPACTION_SETTINGS` (`{enabled:true, reserveTokens:16384, keepRecentTokens:20000}`), type `CompactionResult`.
  - `compact(preparation: CompactionPreparation, model: Model<any>, apiKey: string|undefined, headers?, customInstructions?, signal?, thinkingLevel?, streamFn?, env?, retry?, callbacks?, sessionId?): Promise<CompactionResult>` (core/compaction/compaction.d.ts:144)
  - **Gap**: `prepareCompaction(pathEntries: SessionEntry[], settings)` (compaction.d.ts:135), which produces `CompactionPreparation`, is **not** exported from the package root (runtime check: NOT EXPORTED), and neither is the `CompactionPreparation` type. There are two fallbacks: ① use the exported `findCutPoint` + `estimateTokens` to assemble `{firstKeptEntryId, messagesToSummarize, turnPrefixMessages, isSplitTurn, tokensBefore, previousSummary?, fileOps, settings}` ourselves (compaction.d.ts:118-134), but the extraction function for `fileOps` is not exported either; ② go through `AgentSession.compact(customInstructions?)` (core/agent-session.d.ts:750), which requires using pi's session. Do not import internal dist files by absolute file path: that bypasses exports and may break on upgrade.
- Single tool call: pi-agent-core exports `runToolCall(toolCall, {tools, assistantMessage, context, signal?, onUpdate?, beforeToolCall?, afterToolCall?})`, which takes the same path as the agent loop (prepareArguments → validation → hooks → execute → error wrapping). pi-agent-core dist/agent-loop.d.ts:33-52. `run-pi-reference.ts` uses exactly this. Note that pi-agent-core is not a direct dependency of the root.
