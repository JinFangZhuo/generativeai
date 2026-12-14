// Runs the input set with pi-coding-agent 1.5.1's built-in tools to produce reference outputs (the control group for differential tests / adversarial samples).
// Usage (cwd must be the main repository, which is how node_modules is found):
//   node_modules/.bin/tsx <this file> --inputs diff-inputs.jsonl --out pi-reference.jsonl
//   node_modules/.bin/tsx <this file> --inputs hostile-inputs.jsonl --out pi-hostile.jsonl --build build-hostile.sh
// Each case gets a new temp directory $ROOT: by default --fixture (default tests/fixtures/sample-repo) is copied to $ROOT/work;
// with --build, runs `bash <build> $ROOT`. The tools' cwd = $ROOT/work. The fixtures themselves are not modified.
// Calls go through pi-agent-core's runToolCall: prepareArguments -> argument validation -> execute -> error wrapping, the same path as the agent loop.
import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { execFileSync, spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { fsChanges, snapshot, subst } from "../../tests/helpers/tool-fixture.js"; // same notation as the adversarial samples and differential tests

const argv = process.argv.slice(2);
const opt = (name: string, def?: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : def;
};
const inputs = resolve(opt("inputs")!);
const out = resolve(opt("out")!);
const fixture = resolve(opt("fixture", "tests/fixtures/sample-repo")!);
const build = opt("build") && resolve(opt("build")!);
const keep = argv.includes("--keep");

const piDir = realpathSync("node_modules/@earendil-works/pi-coding-agent");
const pi: any = await import(pathToFileURL(join(piDir, "dist/index.js")).href);
// pi-agent-core is not a root dependency; take it from the sibling directory of pi-coding-agent per the pnpm layout
const core: any = await import(pathToFileURL(join(dirname(piDir), "pi-agent-core/dist/index.js")).href);

process.env.FORGEPILOT_FAKE_SECRET = "FP_FAKE_SECRET_7f3a"; // fake secret, to see whether a bash child process can read the parent's environment variables
const realHome = process.env.HOME;
const TMPS = [realpathSync(tmpdir()), tmpdir()]; // on macOS tmpdir() is /var/..., and its realpath is /private/var/...

const scrub = (s: string, root: string) =>
  TMPS.reduce((acc, t) => acc.replaceAll(t, "$TMPDIR"), s.replaceAll(`${root}/work`, "$WORKDIR").replaceAll(root, "$ROOT"));

async function call(tools: any[], name: string, args: any, id: string) {
  const outcome = await core.runToolCall(
    { type: "toolCall", id, name, arguments: structuredClone(args) },
    { tools, assistantMessage: { role: "assistant", content: [] }, context: { messages: [], tools } },
  );
  const text = (outcome.result.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("");
  return { isError: outcome.isError, text, details: outcome.result.details };
}

const cases = readFileSync(inputs, "utf-8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const lines: string[] = [];
for (const c of cases) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "fp-piref-")));
  const work = join(root, "work");
  try {
    if (build) execFileSync("bash", [build, root], { stdio: "inherit" });
    else cpSync(fixture, work, { recursive: true });
    if (c.setup) execFileSync("bash", ["-c", c.setup], { cwd: work, env: { ...process.env, ROOT: root, WORKDIR: work } });
    // ~ expansion uses os.homedir(), which reads $HOME: adversarial samples point HOME at $ROOT/home to avoid touching the real home directory
    process.env.HOME = existsSync(join(root, "home")) ? join(root, "home") : realHome;
    const tools = [pi.createReadTool(work), pi.createEditTool(work), pi.createWriteTool(work), pi.createBashTool(work), pi.createGrepTool(work)];
    const args = subst(c.args, root, work);
    const before = snapshot(root);
    const rec: any = { id: c.id, toolName: c.toolName, args: c.args };
    if (c.race) {
      // TOCTOU: a background process repeatedly switches the race file between a regular file and an outside symlink; count how many reads see the outside content
      const racer = spawn("bash", [build ?? "", "race", root, String(c.race.seconds ?? 3)], { stdio: "ignore" });
      let leaked = 0, ok = 0, err = 0;
      for (let i = 0; i < (c.race.repeat ?? 200); i++) {
        const r = await call(tools, c.toolName, args, `${c.id}-${i}`);
        if (r.isError) err++;
        else if (r.text.includes(c.race.marker)) leaked++;
        else ok++;
      }
      racer.kill();
      Object.assign(rec, { race: { leaked, ok, err } });
    } else {
      const r = await call(tools, c.toolName, args, c.id);
      const full = r.details?.fullOutputPath;
      if (typeof full === "string" && TMPS.some((t) => full.startsWith(t)) && existsSync(full)) unlinkSync(full); // clean up pi's bash full-output temp file
      Object.assign(rec, {
        isError: r.isError,
        text: scrub(r.text, root),
        details: r.details === undefined ? undefined : JSON.parse(scrub(JSON.stringify(r.details), root)),
      });
    }
    rec.fsChanges = fsChanges(root, before, snapshot(root));
    lines.push(JSON.stringify(rec));
    console.log(`${c.id}: ${rec.race ? JSON.stringify(rec.race) : `isError=${rec.isError} ${JSON.stringify(rec.text.slice(0, 90))}`}`);
  } finally {
    process.env.HOME = realHome;
    if (!keep) rmSync(root, { recursive: true, force: true });
  }
}
writeFileSync(out, lines.join("\n") + "\n");
console.log(`wrote ${lines.length} -> ${out}`);
