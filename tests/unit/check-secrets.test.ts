import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkSecrets } from "../../scripts/check-secrets.js";

// 10A3 key check: uses only fake keys, never reads the real .env
const REPO = join(import.meta.dirname, "../..");
const KEY = "sk-fake-10a3-0123456789abcdef";
let root: string;
const p = (...s: string[]) => join(root, ...s);
const env = { FAKE_KEY: KEY };
/** Temporary git repo; when ignored, writes a .gitignore that ignores .env */
function repo(ignored: boolean): string {
  const dir = p(ignored ? "repo-ok" : "repo-bad");
  mkdirSync(dir);
  execFileSync("git", ["init", "-q"], { cwd: dir });
  if (ignored) writeFileSync(join(dir, ".gitignore"), ".env\n");
  return dir;
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fp-secrets-")));
  mkdirSync(p("scan/a/b"), { recursive: true });
  writeFileSync(p("scan/clean.json"), '{"ok":true}\n');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("checkSecrets", () => {
  it("no hit: no problems", () => {
    expect(checkSecrets({ names: ["FAKE_KEY"], paths: [p("scan"), p("scan/clean.json")], env, repoRoot: repo(true) })).toEqual([]);
  });

  it("hit in file: lists the file without the raw key", () => {
    writeFileSync(p("report.json"), `{"leak":"${KEY}"}`);
    const problems = checkSecrets({ names: ["FAKE_KEY"], paths: [p("report.json"), p("scan")], env, repoRoot: repo(true) });
    expect(problems).toEqual([`value of FAKE_KEY found in ${p("report.json")}`]);
    expect(problems.join("\n")).not.toContain(KEY);
  });

  it("directory recursion: hit in a deep file", () => {
    writeFileSync(p("scan/a/b/run.jsonl"), `x${KEY}y\n`);
    expect(checkSecrets({ names: ["FAKE_KEY"], paths: [p("scan")], env, repoRoot: repo(true) })).toEqual([`value of FAKE_KEY found in ${p("scan/a/b/run.jsonl")}`]);
  });

  it("variable unset or empty: reports the variable name", () => {
    const repoRoot = repo(true);
    for (const e of [{}, { FAKE_KEY: "" }])
      expect(checkSecrets({ names: ["FAKE_KEY"], paths: [p("scan")], env: e, repoRoot })).toEqual(["environment variable FAKE_KEY is unset or empty, cannot check"]);
  });

  it("key inside a binary file: hit", () => {
    writeFileSync(p("scan/a/blob.bin"), Buffer.concat([Buffer.from([0, 255, 1]), Buffer.from(KEY), Buffer.from([0, 0])]));
    expect(checkSecrets({ names: ["FAKE_KEY"], paths: [p("scan")], env, repoRoot: repo(true) })).toEqual([`value of FAKE_KEY found in ${p("scan/a/blob.bin")}`]);
  });

  it("symlinks inside a directory: not followed, each reported as unchecked", () => {
    writeFileSync(p("outside.txt"), KEY);
    mkdirSync(p("outside-dir"));
    writeFileSync(p("outside-dir/x.txt"), KEY);
    symlinkSync(p("outside.txt"), p("scan/a/link.txt"));
    symlinkSync(p("outside-dir"), p("scan/a/b/linkdir"));
    const problems = checkSecrets({ names: ["FAKE_KEY"], paths: [p("scan")], env, repoRoot: repo(true) });
    expect(problems.sort()).toEqual([`symlink not checked: ${p("scan/a/b/linkdir")}`, `symlink not checked: ${p("scan/a/link.txt")}`]);
  });

  it("unreadable files are recorded as problems and scanning continues; other hits are still listed", () => {
    writeFileSync(p("scan/a/locked.txt"), "x");
    chmodSync(p("scan/a/locked.txt"), 0);
    writeFileSync(p("scan/a/b/hit.txt"), KEY);
    const problems = checkSecrets({ names: ["FAKE_KEY"], paths: [p("scan"), p("no-such-file")], env, repoRoot: repo(true) });
    chmodSync(p("scan/a/locked.txt"), 0o600);
    expect(problems.sort()).toEqual(
      [`value of FAKE_KEY found in ${p("scan/a/b/hit.txt")}`, `cannot read ${p("scan/a/locked.txt")}: EACCES`, `cannot read ${p("no-such-file")}: ENOENT`].sort(),
    );
  });

  it("git check itself fails (not a git repo): reported separately, not as not-ignored", () => {
    mkdirSync(p("not-a-repo"));
    const problems = checkSecrets({ names: ["FAKE_KEY"], paths: [p("scan")], env, repoRoot: p("not-a-repo") });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(new RegExp(`^cannot check with git whether \\.env is ignored \\(${p("not-a-repo")}\\)`));
  });

  it(".env not ignored by git: reported", () => {
    expect(checkSecrets({ names: ["FAKE_KEY"], paths: [p("scan")], env, repoRoot: repo(false) })).toEqual([`.env is not ignored by git (${p("repo-bad")})`]);
  });
});

describe("checkSecrets: local path check (10A6, for recording samples to be committed)", () => {
  // Repo inside home dir: the repo path is already covered by the home dir, not reported twice
  const LOCAL = { home: "/Users/fakeuser", repo: "/Users/fakeuser/work/repo", username: "fakeuser" };
  // Recording line with thinking enabled: a local path appears in the thinking content
  const thinkingLine = (text: string) =>
    JSON.stringify({ type: "message_update", assistantMessageEvent: { type: "thinking_delta", contentIndex: 0, delta: text } });

  it("local path in thinking content: reports home dir and username segment by file:line:col, does not re-report the repo path when it is inside home, never prints matched content", () => {
    const f = p("scan/rec.jsonl");
    const line2 = thinkingLine("first look at /Users/fakeuser/work/repo/cli.py line 7");
    writeFileSync(f, `${thinkingLine("ok")}\n${line2}\n`);
    const col = line2.indexOf("/Users/fakeuser") + 1;
    const problems = checkSecrets({ names: [], paths: [p("scan")], env, repoRoot: repo(true), localPaths: LOCAL });
    expect(problems).toEqual([`local path (home dir) found in ${f}:2:${col}`, `local path (username) found in ${f}:2:${col + "/Users/".length}`]);
    expect(problems.join("\n")).not.toContain("/Users/fakeuser");
    expect(problems.join("\n")).not.toContain("cli.py");
  });

  it("repo not inside home dir: repo path reported separately", () => {
    const f = p("scan/rec.jsonl");
    writeFileSync(f, thinkingLine("/srv/build/repo/cli.py"));
    const problems = checkSecrets({ names: [], paths: [p("scan")], env, repoRoot: repo(true), localPaths: { ...LOCAL, repo: "/srv/build/repo" } });
    expect(problems).toEqual([`local path (repo path) found in ${f}:1:${thinkingLine("/srv").indexOf("/srv") + 1}`]);
  });

  it("short common username (me): ordinary words do not count, only path segments match (middle, trailing, backslash paths), multiple hits on one line each reported", () => {
    const f = p("scan/a/me.jsonl");
    const words = "give me some memes, meet me at home; /home/meta/x; /home/mel";
    const paths = "/home/me/x and /home/me and C:\\Users\\me\\y";
    writeFileSync(f, `${words}\n${paths}\n`);
    const problems = checkSecrets({ names: [], paths: [p("scan")], env, repoRoot: repo(true), localPaths: { home: "/Users/nobody", repo: "/srv/r", username: "me" } });
    const cols = ["/me/", "/me ", "\\me\\"].map((seg) => paths.indexOf(seg) + 2);
    expect(problems).toEqual(cols.map((c) => `local path (username) found in ${f}:2:${c}`));
  });

  it("no localPaths: no local path check (raw .tmp recordings get only the key check)", () => {
    writeFileSync(p("scan/rec.jsonl"), thinkingLine("/Users/fakeuser/x"));
    expect(checkSecrets({ names: ["FAKE_KEY"], paths: [p("scan")], env, repoRoot: repo(true) })).toEqual([]);
  });

  it("empty local path value: reported as cannot check rather than treated as pass", () => {
    expect(checkSecrets({ names: [], paths: [p("scan")], env, repoRoot: repo(true), localPaths: { ...LOCAL, username: "" } })).toEqual(["local path (username) is empty, cannot check"]);
  });
});

describe("check-secrets CLI", () => {
  const cli = (args: string[], e: NodeJS.ProcessEnv) => {
    const r = spawnSync(process.execPath, ["--import", "tsx", join(REPO, "scripts/check-secrets.ts"), ...args], { cwd: REPO, env: { ...process.env, ...e }, encoding: "utf8" });
    return { code: r.status, out: r.stdout + r.stderr };
  };

  it("hit: non-zero exit, lists the file, output has no key; no hit: exit 0", () => {
    writeFileSync(p("scan/a/leak.txt"), KEY);
    const hit = cli(["--env", "FAKE_KEY", p("scan")], env);
    expect(hit.code).toBe(1);
    expect(hit.out).toContain(p("scan/a/leak.txt"));
    expect(hit.out).not.toContain(KEY);
    rmSync(p("scan/a/leak.txt"));
    expect(cli(["--env", "FAKE_KEY", p("scan")], env).code).toBe(0);
  }, 20_000);

  it("variable unset: non-zero exit with explanation", () => {
    const r = cli(["--env", "FAKE_KEY_UNSET_10A3", p("scan")], {});
    expect(r.code).toBe(1);
    expect(r.out).toContain("FAKE_KEY_UNSET_10A3 is unset");
  }, 20_000);

  it("--local-paths: checks local home dir, repo path, username; hit exits non-zero and reports only file and position; works without --env", () => {
    const f = p("scan/a/rec.jsonl");
    writeFileSync(f, JSON.stringify({ type: "message_update", assistantMessageEvent: { type: "thinking_delta", delta: `${homedir()}/secret-proj-10a6` } }) + "\n");
    const hit = cli(["--local-paths", p("scan")], {});
    expect(hit.code).toBe(1);
    expect(hit.out).toMatch(new RegExp(`local path \\(home dir\\) found in ${f}:1:\\d+`));
    expect(hit.out).not.toContain("secret-proj-10a6");
    rmSync(f);
    const ok = cli(["--local-paths", "--env", "FAKE_KEY", p("scan")], env);
    expect(ok.code, ok.out).toBe(0);
    expect(ok.out).toContain("local paths");
  }, 20_000);

  it("missing --env or paths: exit 2", () => {
    expect(cli([p("scan")], env).code).toBe(2);
    expect(cli(["--env", "FAKE_KEY"], env).code).toBe(2);
  }, 20_000);
});
