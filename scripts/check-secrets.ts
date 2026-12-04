// Check for key leaks after real API runs: search reports, recordings, etc. for the raw env var values, and confirm .env is git-ignored. Output contains only variable names and files, never values.
// --local-paths also checks for local machine paths (home dir, absolute repo/worktree path when not inside home, username as a path segment); reports only the category and file:line:col, never the matched content. Used for recording samples to be committed
// (raw recordings under .tmp contain local paths from pi's system prompt, so only the key check is run on them).
// Usage: node --env-file=<.env> --import tsx scripts/check-secrets.ts [--env <NAME>...] [--local-paths] <file-or-dir>... (at least one of --env, --local-paths)
// Exit codes: 0 no problems; 1 problems (hit, variable unset, unreadable file, symlink inside a directory, .env not ignored or cannot be checked); 2 bad arguments
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

export type LocalPaths = { home: string; repo: string; username: string };
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const inside = (root: string, p: string) => { const r = relative(root, p); return r === "" || (r !== ".." && !r.startsWith(".." + sep) && !isAbsolute(r)); };

/** Local path checks: a repo inside the home dir is already covered by the home check, so it is not reported twice; the username only matches as a path segment (short usernames like me, ci do not count as ordinary words) */
function localChecks(lp: LocalPaths, problems: string[]): [label: string, re: RegExp][] {
  const checks: [string, RegExp][] = [];
  for (const [label, v] of [["home dir", lp.home], ["repo path", lp.repo], ["username", lp.username]]) if (!v) problems.push(`local path (${label}) is empty, cannot check`);
  if (lp.home) checks.push(["home dir", new RegExp(escape(lp.home), "g")]);
  if (lp.repo && !(lp.home && inside(lp.home, lp.repo))) checks.push(["repo path", new RegExp(escape(lp.repo), "g")]);
  if (lp.username) checks.push(["username", new RegExp(`(?<=[/\\\\])${escape(lp.username)}(?![\\w.-])`, "g")]);
  return checks;
}

/** Returns a list of problems; empty means pass */
export function checkSecrets(o: { names: string[]; paths: string[]; env: NodeJS.ProcessEnv; repoRoot: string; localPaths?: LocalPaths }): string[] {
  const problems: string[] = [];
  const cantRead = (f: string, e: unknown) => problems.push(`cannot read ${f}: ${(e as NodeJS.ErrnoException).code ?? String(e)}`);
  const values = o.names.flatMap((name) => {
    if (o.env[name]) return [[name, o.env[name]] as const];
    problems.push(`environment variable ${name} is unset or empty, cannot check`);
    return [];
  });
  const locals = o.localPaths ? localChecks(o.localPaths, problems) : [];
  // Paths given as arguments are followed as usual; symlinks inside directories are not followed and are recorded as unchecked (fail safe). readdirSync's recursive option enters symlinked dirs, so we walk manually
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const f = join(dir, e.name);
      if (e.isSymbolicLink()) problems.push(`symlink not checked: ${f}`);
      else if (e.isDirectory()) visit(f, walk);
      else if (e.isFile()) files.push(f);
    }
  };
  const visit = (p: string, fn: (p: string) => void) => {
    try {
      fn(p);
    } catch (e) {
      cantRead(p, e);
    }
  };
  for (const p of o.paths) visit(p, (p) => (statSync(p).isDirectory() ? walk(p) : files.push(p)));
  // shortcut: reads whole files into memory, fine for small dirs like reports and recordings; switch to streaming for large dirs
  for (const f of files) {
    try {
      const buf = readFileSync(f);
      for (const [name, value] of values) if (buf.includes(value)) problems.push(`value of ${name} found in ${f}`);
      // Only finds paths that appear whole: relies on recordings writing complete partial/message_end lines; a path split across individual deltas will be missed
      if (locals.length)
        buf.toString("utf8").split("\n").forEach((line, i) => {
          for (const [label, re] of locals) for (const m of line.matchAll(re)) problems.push(`local path (${label}) found in ${f}:${i + 1}:${m.index + 1}`);
        });
    } catch (e) {
      cantRead(f, e);
    }
  }
  const git = spawnSync("git", ["check-ignore", "-q", ".env"], { cwd: o.repoRoot, encoding: "utf8" });
  if (git.status === 1) problems.push(`.env is not ignored by git (${o.repoRoot})`);
  else if (git.status !== 0) problems.push(`cannot check with git whether .env is ignored (${o.repoRoot}): ${git.error?.message ?? git.stderr.trim()}`);
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let names: string[] = [];
  let paths: string[] = [];
  let local = false;
  try {
    const { values, positionals } = parseArgs({ options: { env: { type: "string", multiple: true }, "local-paths": { type: "boolean" } }, allowPositionals: true });
    [names, paths, local] = [values.env ?? [], positionals, values["local-paths"] ?? false];
  } catch {}
  if ((!names.length && !local) || !paths.length) {
    process.stderr.write("check-secrets: usage: [--env <NAME>...] [--local-paths] <file-or-dir>... (at least one of --env, --local-paths)\n");
    process.exit(2);
  }
  const repoRoot = join(import.meta.dirname, "..");
  const localPaths = local ? { home: homedir(), repo: realpathSync(repoRoot), username: userInfo().username } : undefined;
  const problems = checkSecrets({ names, paths, env: process.env, repoRoot, localPaths });
  for (const p of problems) process.stderr.write(`check-secrets: ${p}\n`);
  if (problems.length) process.exit(1);
  const checked = [...(names.length ? [`${names.join(", ")} not found`] : []), ...(local ? ["no local paths"] : [])].join("; ");
  process.stdout.write(`check-secrets: ok (${checked} in ${paths.length} path(s); .env ignored)\n`);
}
