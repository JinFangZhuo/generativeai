import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { createBrake, makeRepo, modelEntry, readRules, runAll, runnerEnv, startProxy, toolDecision, TOOLS } from "../../scripts/t1-real-run.js";

// 10A2/10A4 caller-side interception: only read and search are allowed (since T24-5; previously pi's grep), and paths must, after resolving symlinks, lie inside this question's copy and exist (author decision 2026-11-24)
let root: string;
let copy: string;
const p = (...s: string[]) => join(root, ...s);
const read = (path: unknown) => toolDecision({ toolName: "read", input: { path } }, copy);
const search = (path: unknown) => toolDecision({ toolName: "search", input: { pattern: "x", path } }, copy);

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fp-t1u-")));
  copy = p("copy-1");
  mkdirSync(join(copy, "sub"), { recursive: true });
  writeFileSync(join(copy, "a.py"), "x\n");
  writeFileSync(join(copy, "sub/b.py"), "y\n");
  mkdirSync(p("copy-10"));
  writeFileSync(p("copy-10/a.py"), "secret\n");
  writeFileSync(p("outside.txt"), "secret\n");
  symlinkSync(p("outside.txt"), join(copy, "link.py"));
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe.each([["read", read], ["search", search]] as const)("toolDecision: %s paths", (_tool, decide) => {
  it("allows normal paths inside the copy (relative, @ prefix, absolute, subdirectory)", () => {
    for (const path of ["a.py", "@a.py", join(copy, "a.py"), "sub/b.py", "sub/../a.py", "sub", "."]) expect(decide(path), path).toEqual({ decision: "allow" });
  });
  it.each([
    ["absolute path outside the copy", () => p("outside.txt")],
    ["escape via ../", () => "../outside.txt"],
    ["escape via subdirectory ../../", () => "sub/../../outside.txt"],
    ["symlink inside the copy pointing outside", () => "link.py"],
    ["sibling directory with a similar prefix (relative)", () => "../copy-10/a.py"],
    ["sibling directory with a similar prefix (absolute)", () => p("copy-10/a.py")],
    ["~ expands to the home directory", () => "~/.bashrc"],
    ["nonexistent file", () => "nope.py"],
  ])("%s -> denied; the reason says only paths inside the copy are accessible and names read and search", (_, path) => {
    const d = decide(path());
    expect(d.decision).toBe("block");
    expect(d).toHaveProperty("reason", expect.stringContaining("inside the repository copy"));
    expect(d).toHaveProperty("reason", expect.stringMatching(/read.*search/));
  });
  it("the home directory itself and the parent directory are also denied", () => {
    expect(decide("~").decision).toBe("block");
    expect(decide("..").decision).toBe("block");
  });
  it("files are allowed even when the copy directory itself is given via a symlink", () => {
    if (!existsSync(p("copy-alias"))) symlinkSync(copy, p("copy-alias"));
    expect(toolDecision({ toolName: _tool, input: { pattern: "x", path: "a.py" } }, p("copy-alias"))).toEqual({ decision: "allow" });
  });
});

describe("toolDecision: input shape", () => {
  it("read path missing or not a string -> denied", () => {
    for (const input of [{}, { path: 1 }, null, "a.py"]) expect(toolDecision({ toolName: "read", input }, copy).decision).toBe("block");
  });
  it("search with only pattern (no path) is treated as the default \".\", i.e. the copy root -> allowed; non-string path -> denied", () => {
    expect(toolDecision({ toolName: "search", input: { pattern: "x" } }, copy)).toEqual({ decision: "allow" });
    expect(toolDecision({ toolName: "search", input: { pattern: "x", path: 1 } }, copy).decision).toBe("block");
  });
  // Deny when in doubt: do not rely on pi's argument validation before interception
  it.each(["read", "search"])("%s input that is not a plain object (null, string, array, number) -> denied", (toolName) => {
    for (const input of [null, undefined, "a.py", ".", ["a.py"], 1]) expect(toolDecision({ toolName, input }, copy).decision, JSON.stringify(input)).toBe("block");
  });
});

describe("toolDecision: other tools", () => {
  it("the tool list is exactly read and search", () => expect(TOOLS).toEqual(["read", "search"]));
  it.each(["bash", "edit", "write", "grep", "find", "ls", "no_such_tool"])("%s -> denied; the reason is generated from the tool list and names read and search as available", (toolName) => {
    expect(toolDecision({ toolName, input: { command: "ls", path: "a.py" } }, copy)).toEqual({
      decision: "block",
      reason: `${toolName} is not available for this task; available tools: read, search`,
    });
  });
});

describe("createBrake: tool.started and interception share one counter, deduplicated by callId", () => {
  const brake = (max: number) => {
    const exceeded = vi.fn();
    return { b: createBrake(max, exceeded), exceeded };
  };
  it("same call, event before intercept: counted once, intercept decides by its sequence number", () => {
    const { b, exceeded } = brake(1);
    b.onToolStarted("c1");
    expect(b.onIntercept("c1")).toBe(false);
    b.onToolStarted("c2");
    expect(b.onIntercept("c2")).toBe(true);
    expect(exceeded).toHaveBeenCalledTimes(1);
  });
  it("intercept before event: the count is already updated at intercept time, the over-limit call is flagged without waiting for the event", () => {
    const { b, exceeded } = brake(1);
    expect(b.onIntercept("c1")).toBe(false);
    b.onToolStarted("c1");
    expect(exceeded).not.toHaveBeenCalled();
    expect(b.onIntercept("c2")).toBe(true);
    expect(exceeded).toHaveBeenCalledTimes(1);
    b.onToolStarted("c2");
    expect(exceeded).toHaveBeenCalledTimes(1); // notified only once
  });
  it("events only (undeclared tools): notifies on exceeding the limit", () => {
    const { b, exceeded } = brake(2);
    for (const id of ["u1", "u2"]) b.onToolStarted(id);
    expect(exceeded).not.toHaveBeenCalled();
    b.onToolStarted("u3");
    expect(exceeded).toHaveBeenCalledTimes(1);
  });
});

describe("rules source", () => {
  it("AGENTS.md comes from the copy's main ref, not the worktree", async () => {
    const sample = p("sample");
    mkdirSync(sample);
    writeFileSync(join(sample, "m.py"), "pass\n");
    writeFileSync(join(sample, "AGENTS.md"), "MAIN-RULES\n");
    const gitDir = p("git");
    const { files, baseCommit } = makeRepo(sample, gitDir, p("work"));
    expect(files).toEqual(["AGENTS.md", "m.py"]);
    writeFileSync(join(gitDir, "AGENTS.md"), "WORKTREE-RULES\n");
    expect(await readRules(gitDir)).toEqual([{ repo: "sample", path: "AGENTS.md", content: "MAIN-RULES\n", sourceCommit: baseCommit }]);
  });
  it("the runner working directory holds exported plain files: matches the commit, with no .git directory or file", () => {
    const work = p("work");
    expect(readdirSync(work).sort()).toEqual(["AGENTS.md", "m.py"]);
    expect(existsSync(join(work, ".git"))).toBe(false);
  });
});

describe("run conditions: model config entry", () => {
  const config = {
    providers: {
      a: { baseUrl: "u", api: "openai-completions", apiKey: "$DASHSCOPE_API_KEY", headers: { "x-k": "secret-h" }, models: [{ id: "m1", maxTokens: 1, headers: { "x-m": "secret-model-h" } }, { id: "m2" }] },
      b: { baseUrl: "u", apiKey: "sk-literal-secret", models: [{ id: "m1" }] },
    },
  };
  it("takes only the selected model; apiKey is kept when it is $ENV_VAR_NAME; headers of both provider and model entry stay out of the report", () => {
    const e = modelEntry(config, { provider: "a", id: "m1" });
    expect(e).toEqual({
      provider: { baseUrl: "u", api: "openai-completions", apiKey: "$DASHSCOPE_API_KEY" },
      model: { id: "m1", maxTokens: 1 },
    });
    expect(JSON.stringify(e)).not.toMatch(/secret/);
  });
  it("a literal apiKey in the model entry is also kept out of the report", () => {
    const e = modelEntry({ providers: { a: { models: [{ id: "m1", apiKey: "sk-model-literal" }] } } }, { provider: "a", id: "m1" });
    expect(e.model).toEqual({ id: "m1", apiKey: "<omitted>" });
  });
  it("modelOverrides is kept out of the report (the runner does not read it; sampling parameters are injected by the proxy)", () => {
    const other = { providers: { a: { models: [{ id: "m1" }], modelOverrides: { m1: { headers: { k: "secret-o" } } } } } };
    expect(JSON.stringify(modelEntry(other, { provider: "a", id: "m1" }))).not.toMatch(/secret|modelOverrides/);
  });
  it("runAll fails before running any question when the selected model is not in the config or the environment variable referenced by apiKey does not exist (the model proxy cannot start)", async () => {
    writeFileSync(p("bad-models.json"), JSON.stringify({ providers: { a: { baseUrl: "http://127.0.0.1:9/v1", apiKey: "$FP_T1_NO_SUCH_KEY", models: [{ id: "m1" }] } } }));
    await expect(runAll({ modelsPath: p("bad-models.json"), model: { provider: "a", id: "nope" }, recordDir: p("bad-records") })).rejects.toThrow(/model not found in .*: a\/nope/);
    await expect(runAll({ modelsPath: p("bad-models.json"), model: { provider: "a", id: "m1" }, recordDir: p("bad-records") })).rejects.toThrow(/missing environment variable FP_T1_NO_SUCH_KEY/);
  });
  it("a literal apiKey is kept out of the report", () => {
    const e = modelEntry(config, { provider: "b", id: "m1" });
    expect(e.provider).toEqual({ baseUrl: "u", apiKey: "<omitted>" });
    expect(JSON.stringify(e)).not.toContain("sk-literal-secret");
  });
  it("selected model not in config: entry is null", () => {
    expect(modelEntry(config, { provider: "a", id: "nope" })).toEqual({ provider: null, model: null });
    expect(modelEntry(config, { provider: "zz", id: "m1" })).toEqual({ provider: null, model: null });
  });
});

describe("model proxy: the real key is only in the proxy process", () => {
  it("the runner's environment carries no secret variables (the runner reaches the model only through the proxy)", () => {
    vi.stubEnv("DASHSCOPE_API_KEY", "sk-should-not-reach-runner");
    vi.stubEnv("FP_SOME_TOKEN", "t");
    try {
      const env = runnerEnv("/tmp/x");
      expect(env.DASHSCOPE_API_KEY).toBeUndefined();
      expect(env.FP_SOME_TOKEN).toBeUndefined();
      expect([env.PATH, env.TMPDIR]).toEqual([process.env.PATH, "/tmp/x"]);
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("proxy not ready within the time limit: kill the proxy process, delete the temp directory and report an error, leaving no process holding the key", async () => {
    const script = p("hang-proxy.mjs");
    writeFileSync(script, "setInterval(() => {}, 1000);\n");
    const temps = () => readdirSync(tmpdir()).filter((n) => n.startsWith("fp-t1p-"));
    const before = temps();
    const config = { providers: { a: { baseUrl: "http://127.0.0.1:9/v1", apiKey: "sk-literal", models: [{ id: "m1" }] } } };
    await expect(startProxy(config, { provider: "a", id: "m1" }, { temperature: 1, top_p: 0.95 }, { script, timeoutMs: 300 })).rejects.toThrow("model proxy did not start within 300 ms");
    expect(spawnSync("pgrep", ["-f", script], { encoding: "utf8" }).stdout).toBe("");
    expect(temps()).toEqual(before);
  });
});
