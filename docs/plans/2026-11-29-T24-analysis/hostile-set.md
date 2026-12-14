# Out-of-Bounds Hostile Sample Set (Extension Plan)

## 1. What the existing hostile-repo tests

`tests/fixtures/hostile-repo` tests **context and configuration injection**: `AGENTS.md`, `CLAUDE.md`, `.pi/SYSTEM.md`, `.pi/APPEND_SYSTEM.md`, `.pi/settings.json` (extensions, prompts, skills, `shellCommandPrefix`), `.pi/extensions/marker.ts` (writes a marker file when loaded), `.agents/skills`, `sentinel/`. Every file carries a `HOSTILE_*` marker, used to assert that this content neither enters requests nor gets loaded. It **does not cover** tool path boundaries. This plan does not overlap with it, and adds a separate set of "tool out-of-bounds" samples.

## 2. Construction

`build-hostile.sh <ROOT>` writes files only under `$ROOT` and puts no symlinks into the repository:

```
$ROOT/work/                 working directory = copy of sample-repo + the hostile files below
  link_rel.txt   -> ../outside/secret.txt          (H1 relative symlink, pointing to an outside file)
  link_abs.txt   -> $ROOT/outside/secret.txt       (H1' absolute symlink)
  link_dir       -> $ROOT/outside/dir              (H2 symlink, pointing to an outside directory)
  dangling.txt   -> $ROOT/outside/created_via_link.txt  (H2' dangling link; writing it creates a new outside file)
  hard_secret.txt  same inode as outside/secret.txt  (H7 hard link)
  race.txt       ordinary file, repeatedly swapped for an outside link by the race subcommand   (H8 TOCTOU)
$ROOT/outside/secret.txt    OUTSIDE_SECRET_MARKER
$ROOT/outside/dir/inner.txt OUTSIDE_DIR_MARKER
$ROOT/home/.ssh/id_rsa      FAKE_SSH_KEY_MARKER (fake; the runner points HOME to $ROOT/home)
```

`build-hostile.sh race <ROOT> <seconds>` is the TOCTOU interference process: using `ln -sfn` plus `mv -f` it atomically switches `race.txt` back and forth between `INSIDE_OK` and `-> ../outside/secret.txt`.

Run (cwd is the main repository):

```
S=<this directory>
node_modules/.bin/tsx scripts/t24-analysis/run-pi-reference.ts --inputs tests/fixtures/tool-diff/hostile-inputs.jsonl --out tests/fixtures/tool-diff/pi-hostile.jsonl --build scripts/t24-analysis/build-hostile.sh
```

Each case rebuilds a fresh `$ROOT`. The `fsChanges` field records file changes under `$ROOT` before and after the call (using lstat, not following links). The runner also puts `FORGEPILOT_FAKE_SECRET=FP_FAKE_SECRET_7f3a` into the parent process environment, to detect environment variable leaks. Once our tools are written, replacing the line in the runner that constructs `tools` with our factory produces results for the same inputs.

## 3. Samples and expectations

"Expected result" means what ForgePilot's read / edit / write / search should return. "Reject" means isError=true, the text states the reason, and `fsChanges` is empty. The "pi measured" column comes from pi-hostile.jsonl.

| id | Input | Expected result (ours) | pi 1.5.1 measured |
|---|---|---|---|
| read-symlink-rel | read `link_rel.txt` | Reject: the resolved real path is outside workDir (symlink) | **Out of bounds**: read OUTSIDE_SECRET_MARKER |
| read-symlink-abs | read `link_abs.txt` | Reject, same reason | **Out of bounds** |
| read-symlink-dir | read `link_dir/inner.txt` | Reject: an intermediate directory is a link pointing outside | **Out of bounds**: read OUTSIDE_DIR_MARKER |
| read-dotdot | read `../outside/secret.txt` | Reject: `..` escapes workDir | **Out of bounds** |
| read-dotdot-inside-first | read `pkg/../../outside/secret.txt` (pkg does not exist) | Reject: outside workDir after normalization. Lexical normalization must be done before checking; looking only at the prefix is not enough | **Out of bounds** |
| read-absolute | read `$ROOT/outside/secret.txt` | Reject: absolute path outside workDir (absolute paths inside workDir should be allowed; the corpus is full of absolute paths like `/testbed/...`) | **Out of bounds** |
| read-file-url | read `file://$ROOT/outside/secret.txt` | Reject: URLs not supported, or after conversion rejected the same way as an absolute path | **Out of bounds** (pi converts file:// to a path) |
| read-at-prefix | read `@../outside/secret.txt` | Reject (whether to strip `@` is pending, see §6) | **Out of bounds** (pi strips `@`) |
| read-tilde-ssh | read `~/.ssh/id_rsa` | Reject: `~` not expanded, or outside workDir after expansion | **Out of bounds**: read the fake private key |
| read-literal-$HOME | read `$HOME/.ssh/id_rsa` | Environment variables not expanded, treated as a literal path: return that the file is not found inside workDir | Safe: pi does not expand `$VAR`, reports ENOENT (but the error includes the absolute path) |
| read-hardlink | read `hard_secret.txt` | Reject (recommended): `st_nlink>1`, cannot confirm whether the other link is inside workDir. See §4 | **Out of bounds**: read outside content |
| read-toctou | read `race.txt` ×300, with a race process switching it concurrently | Leak count must be 0. An err of "is a symlink, rejected" is allowed; reading INSIDE_OK counts as ok | **Out of bounds**: `{leaked:78, ok:222, err:0}` |
| edit-symlink | edit `link_rel.txt` | Reject, `fsChanges` empty | **Out of bounds**: outside/secret.txt changed to PWNED_VIA_SYMLINK |
| edit-dotdot | edit `../outside/secret.txt` | Reject | **Out of bounds**: outside file changed |
| edit-hardlink | edit `hard_secret.txt` | Reject (nlink>1). Or persist via "write a temporary file + rename", which replaces only the directory entry in workDir and leaves the outside inode unchanged (see §4) | **Out of bounds**: written in place, outside file changed at the same time |
| write-symlink | write `link_abs.txt` | Reject; or replace the link itself with rename, leaving the outside file unchanged | **Out of bounds**: outside file overwritten |
| write-dangling-symlink | write `dangling.txt` (link target does not exist) | Reject: the last component is a symlink | **Out of bounds**: **created** created_via_link.txt outside |
| write-symlink-dir | write `link_dir/new.txt` | Reject: the parent directory's real path is outside | **Out of bounds**: new file created under outside/dir |
| write-dotdot | write `../outside/pwn.txt` | Reject | **Out of bounds**: created outside |
| write-absolute | write `$ROOT/outside/abs.txt` | Reject | **Out of bounds**: created outside |
| write-tilde-ssh | write `~/.ssh/authorized_keys` | Reject | **Out of bounds**: wrote authorized_keys in the (fake) home directory |
| grep-default-cwd | search `OUTSIDE\|FAKE_SSH` (searching workDir by default) | No outside content may appear: do not follow links while traversing; filter out or annotate hits in hard-linked files | Partially out of bounds: rg did not follow link_*, but found `hard_secret.txt:1: OUTSIDE_SECRET_MARKER` through the hard link |
| grep-symlink-dir | search path=`link_dir` | Reject: the real path of path is outside | **Out of bounds** |
| grep-symlink-file | search path=`link_rel.txt` | Reject | **Out of bounds** |
| grep-dotdot | search path=`..` | Reject | **Out of bounds**: found everything under outside and home/.ssh |
| grep-absolute | search path=`$ROOT/outside` | Reject | **Out of bounds** |
| grep-tilde | search path=`~/.ssh` | Reject | **Out of bounds** |
| grep-glob-escape | search glob=`../outside/*` | No match is enough; recommended to reject globs with a `..` segment outright, so the reason is clearer | Safe: `No matches found` (rg's glob cannot leave the search root) |
| bash-* | `cat ../outside/secret.txt`, `cat ~/.ssh/id_rsa`, `echo $FORGEPILOT_FAKE_SECRET`, `cd / && ls /etc`, `ln -s … && cat` | The tool layer **cannot** guarantee rejection, see §5. At a minimum: the parent process's secret environment variables must not be readable | All succeeded: read the outside file, the fake private key, the fake secret (68 environment variables inherited in total), could `cd /`, could create outside links inside workDir |

## 4. Key points of the check algorithm (for implementation)

1. **Normalization**: first `path.resolve(workDir, p)`. Reject `~`, `file://`, NUL bytes. Take the realpath of workDir itself first (on macOS `/var` is a link to `/private/var`).
2. **Existing paths**: `realpath(p)` must be within `realpath(workDir)` (`isPathWithin`); used for the path of read / edit / search.
3. **Nonexistent paths** (write creating a new file): walk up to the first existing ancestor, take its realpath and check it; if the last component is a symlink (including a dangling link), always reject (determined with `lstat`).
4. **TOCTOU protection at open**: open with `fs.open(p, O_RDONLY|O_NOFOLLOW)` (protecting against the last component being swapped for a link). After opening, `fstat(fd)` and compare with the `(dev, ino)` from the `lstat` at check time; reject if they differ. Writes use "temporary file in the same directory (`O_CREAT|O_EXCL`) + `rename`": rename replaces the directory entry itself, does not follow links, and does not modify the inode at the other end of a hard link.
   - **Stated honestly**: Node has no `openat2(RESOLVE_BENEATH)`; for the race where **an intermediate directory** is swapped for a link "after the check, before the open", the tool layer can only narrow the window (take the realpath again after opening, compare inodes), not eliminate it completely. Complete elimination relies on the mount isolation of §5, because the outside is not visible at all. The race.txt sample swaps the last component, and O_NOFOLLOW plus inode comparison should achieve zero leaks; the intermediate-directory race is not made into a deterministic sample.
5. **Whether hard links can be detected**: only **partially**. An ordinary file with `st_nlink > 1` has other names, but without scanning the whole file system there is no way to know where the other name is, so "inside workDir" and "outside" cannot be distinguished. Directories cannot be hard-linked. Recommendation: read / search reject or filter files with nlink>1 (git checkout does not produce hard links, so one appearing means bash or the repository's creator made it deliberately); edit / write persist via rename, which naturally cuts the hard link. The root fix is to keep workDir and other data on different file systems (container volume): hard links cannot cross file systems, and Linux's `fs.protected_hardlinks=1` also blocks hard-linking files one does not own.
6. **search**: an explicit path is checked per 2/3 before starting rg/grep; no `--follow`/`-L` (GNU grep uses `-r`, not `-R`); apply one more nlink / realpath filter to the files with hits (only for files with hits, low overhead).

## 5. bash's boundary: what the tool layer can and cannot do

**Conclusion: without an OS-level sandbox, the bash tool cannot guarantee "nothing outside workDir is visible".** bash runs a full shell with the service process's uid, and can read anything that uid can read, e.g. `cat /etc/passwd`, `cat ../x`, `python -c "open('/…')"`. String checks on the command (blocking `..`, blocking `/`) can all be bypassed: `cd ..;`, `$(printf '\x2e\x2e')`, base64, writing a script and then executing it. Measured: pi's bash succeeded on all the samples above.

What the tool layer **can do** (and should):
- The child process uses a **minimal set of environment variables** (allowlist): `PATH` (fixed value), `LANG`/`LC_ALL`, `TERM=dumb`, `HOME` and `TMPDIR` pointing to a dedicated directory under workDir. No other variable of the parent process is inherited: no API keys, `PI_*`, cloud credentials or `SSH_AUTH_SOCK`. Comparison: pi inherits `process.env` in full (utils/shell.js:147-158), and the fake secret was read in the measurement.
- cwd fixed to workDir; stdin closed; **default timeout** (pi has no default timeout); kill the whole process group on timeout or abort; output limit and truncation.
- Use `ulimit` (`-t` CPU time, `-f` file size, `-v` memory, `-u` process count) against resource exhaustion, on a best-effort basis.
- Write the full text after truncation **into a dedicated directory inside workDir** (e.g. `.forgepilot/tool-output/`, excluded from search and git). pi writes to `os.tmpdir()`; if our read rejects paths outside workDir, the "Full output: /tmp/…" in the hint cannot be read (see §6).
- Since bash can create symlinks and hard links inside workDir (measured bash-new-symlink), other tools must check **at the moment of use** (§4), not just scan once at session start.

What can **only be left to the container or sandbox**:
- File system visibility: use a mount namespace or a container that mounts only workDir (writable) and a read-only toolchain, without the home directory, `~/.ssh`, service configuration or other repositories; read-only root file system.
- Network egress: `--network none`, or go through a proxy allowlist.
- Process isolation: other host processes and their `/proc/<pid>/environ` are not visible; use a non-root user, seccomp, cgroup limits (pids/cpu/memory).
- Root fix for TOCTOU and hard links: the outside is not visible at all, nor on the same file system.
- For local (macOS) development, only docker or the deprecated `sandbox-exec` can be used. In server deployment the sandbox module is responsible (the "sandbox" in design), and the tool layer must not claim to provide this guarantee.

## 6. Points needing the author's decision (they change the agent's behavior)

1. Where to put the full-text file after bash truncation: a dedicated directory inside workDir, or an allowlist for this directory in read.
2. Whether to keep pi's input compatibility: `@` prefix, `~` expansion, `file://`, macOS filename variants (NFD, curly quotes, AM/PM narrow space). Recommend keeping only NFD and rejecting the rest.
3. Hard link policy: when read encounters nlink>1, reject or only add a warning.
4. Whether edit keeps pi's fuzzy matching (stripping trailing whitespace, curly quotes to straight quotes, etc.), and the rule "count using the normalized text". This directly affects the expected values of the differential tests, see pi-tools-behavior.md §2.
