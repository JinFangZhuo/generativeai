import { randomBytes } from "node:crypto";
import { closeSync, constants, fchmodSync, fstatSync, lstatSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { ToolError } from "./result.js";

/** Repository roots the tools can read and the single writable root (019); read includes write */
export interface ToolRoots {
  read: string[];
  write: string;
}

/** Whether p is inside root (including root itself); both should be real paths */
export const inside = (root: string, p: string) => {
  const r = relative(root, p);
  return r === "" || (r !== ".." && !r.startsWith(".." + sep) && !isAbsolute(r));
};
const code = (e: unknown) => (e as NodeJS.ErrnoException).code;
/** Write Node system errors (ELOOP, EACCES, NUL bytes, etc.) as the contract text `cannot <verb> <path>: <error code>` */
export const fsError = (verb: string, path: string, e: unknown) => (e instanceof ToolError ? e : new ToolError(`cannot ${verb} ${path}: ${code(e) ?? (e as Error).message}`));

const MAX_FILE_BYTES = 64 * 1024 * 1024;

/** Shared path explanation in the tool descriptions given to the model (tools.md 1.4–1.6) */
export const pathHelp = (roots: ToolRoots) =>
  `Paths are relative to ${roots.write} or absolute inside the repository roots; paths starting with ~ and file: URLs are rejected, environment variables are not expanded.`;

/** #11 only warns, does not reject; replaced: after edit / write commit with rename, other names still point to the old content */
export const hardLinkWarning = (path: string, nlink: number, replaced: boolean) =>
  replaced
    ? `[warning] ${path} had ${nlink} hard links; it was replaced with a new file, so the other links keep the old content`
    : `[warning] ${path} has ${nlink} hard links; another name may be outside the tool roots`;

/**
 * tools.md 1.3. Relative paths resolve against the write root; paths starting with `~` and `file:` URLs are rejected, and a leading `@` is an ordinary relative path (#10, revised by the author 2026-11-30);
 * after resolving all symlinks (including intermediate directories) the path must be inside a read root (read) or the write root (write). Returns the real path; file tools do I/O only on it.
 */
export function resolveInRoots(roots: ToolRoots, path: string, mode: "read" | "write"): string {
  if (path.startsWith("~")) throw new ToolError(`paths starting with ~ are not supported; use a path inside ${roots.write}: ${path}`);
  if (/^file:/i.test(path)) throw new ToolError(`file: URLs are not supported; use a path inside ${roots.write}: ${path}`);
  const abs = resolve(roots.write, path);
  const real = realPath(abs, path);
  const allowed = mode === "write" ? [roots.write] : roots.read;
  const within = (rs: string[], p: string) => rs.some((r) => inside(realpathSync(r), p) || inside(r, p));
  if (allowed.some((r) => inside(realpathSync(r), real))) return real;
  if (mode === "write" && roots.read.some((r) => inside(realpathSync(r), real))) throw new ToolError(`path is in a read-only root: ${path}`);
  throw new ToolError(`path is outside the ${mode} roots${within(allowed, abs) ? " after resolving symbolic links" : ""}: ${path}`);
}

/** A nonexistent tail (write creating a file) is appended to the real path of the deepest existing ancestor; dangling links are rejected */
function realPath(abs: string, path: string): string {
  const rest: string[] = [];
  for (let p = abs; ; p = dirname(p)) {
    try {
      return join(realpathSync(p), ...rest);
    } catch (e) {
      if (code(e) !== "ENOENT" && code(e) !== "ENOTDIR") throw fsError("resolve", path, e);
    }
    let link = false;
    try {
      link = lstatSync(p).isSymbolicLink();
    } catch {} // does not exist: keep looking upward
    if (link) throw new ToolError(`path is a symbolic link whose target does not exist: ${path}`);
    rest.unshift(basename(p));
  }
}

/**
 * Read the real path returned by resolveInRoots. O_NOFOLLOW: opening fails if the last component was replaced by a link after the check (TOCTOU);
 * races on intermediate directories cannot be eliminated in the tool layer and rely on the container (hostile-set.md section 4). O_NONBLOCK keeps opening a FIFO from hanging.
 */
export function readReal(real: string, path: string): { data: Buffer; nlink: number; mode: number } {
  let fd: number;
  try {
    fd = openSync(real, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (e) {
    if (code(e) === "ENOENT" || code(e) === "ENOTDIR") throw new ToolError(`file not found: ${path}`);
    if (code(e) === "ELOOP") throw new ToolError(`path changed to a symbolic link while being opened: ${path}`);
    throw fsError("open", path, e);
  }
  try {
    const st = fstatSync(fd);
    if (st.isDirectory()) throw new ToolError(`${path} is a directory; use bash ls to list it`);
    if (!st.isFile()) throw new ToolError(`${path} is not a regular file`);
    if (st.size > MAX_FILE_BYTES) throw new ToolError(`${path} is ${st.size} bytes, over the 64MB limit; use bash head or sed to look at parts of it`);
    return { data: readFileSync(fd), nlink: st.nlink, mode: st.mode };
  } catch (e) {
    throw fsError("open", path, e);
  } finally {
    closeSync(fd);
  }
}

/**
 * Temporary file in the same directory `.fp-<8 hex digits>` (exclusive creation with wx, retry with another name on collision) + rename: replaces the directory entry itself, does not follow links,
 * and does not change the inode at the other end of a hard link (tools.md 1.3). The name is short, so even long file names do not exceed 255 bytes; on failure only the temporary file created this time is deleted.
 */
export function replaceFile(real: string, content: string, path: string, mode?: number) {
  let tmp: string | undefined;
  try {
    let fd: number | undefined;
    for (let i = 0; fd === undefined; i++) {
      const name = join(dirname(real), `.fp-${randomBytes(4).toString("hex")}`);
      try {
        fd = openSync(name, "wx");
        tmp = name;
      } catch (e) {
        if (code(e) !== "EEXIST" || i >= 4) throw e;
      }
    }
    try {
      writeFileSync(fd, content);
      if (mode !== undefined) fchmodSync(fd, mode & 0o7777);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp!, real);
  } catch (e) {
    if (tmp) rmSync(tmp, { force: true });
    throw fsError("write", path, e);
  }
}
