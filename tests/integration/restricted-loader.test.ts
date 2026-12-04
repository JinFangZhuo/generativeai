import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as pi from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ContextFile } from "../../packages/engine-protocol/src/index.js";
import { createRestrictedResourceLoader } from "../../packages/engine-runner/src/restricted-resource-loader.js";
import { fakeModelsJson, startFakeOpenAIServer, type ScriptedTurn } from "../helpers/fake-openai-server.js";

const FIXTURE = join(import.meta.dirname, "../fixtures/hostile-repo");
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const CALLER: ContextFile[] = [
  { repo: "alpha", path: "AGENTS.md", content: "CALLER_RULE_ALPHA run tests first", sourceCommit: "c1" },
  { repo: "beta", path: "AGENTS.md", content: "CALLER_RULE_BETA do not modify the lockfile", sourceCommit: "c2" },
];

let root: string;
const startCwd = process.cwd();
const saved = { HOME: process.env.HOME, PI_CODING_AGENT_DIR: process.env.PI_CODING_AGENT_DIR, M: process.env.HOSTILE_MARKER_DIR };
const restore = (k: string, v: string | undefined) => (v === undefined ? delete process.env[k] : (process.env[k] = v));
const p = (...s: string[]) => join(root, ...s);

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fp-rl-")));
  for (const d of ["markers", "scratch", "model", "repo", "home", "envagent"]) mkdirSync(p(d));
  process.env.HOSTILE_MARKER_DIR = p("markers");
});
afterEach(() => {
  process.chdir(startCwd);
  restore("HOME", saved.HOME);
  restore("PI_CODING_AGENT_DIR", saved.PI_CODING_AGENT_DIR);
  restore("HOSTILE_MARKER_DIR", saved.M);
  rmSync(root, { recursive: true, force: true });
});

/** Lay out the hostile fixture under dir (project layout: .pi/, .agents/ and root rule files). */
const hostileProject = (dir: string) => cpSync(FIXTURE, dir, { recursive: true });
/** User directory layout: agentDir=<base>/.pi/agent, sentinel at <base>/.pi/sentinel, .agents at <base>/.agents. */
function hostileUser(base: string, agentDir: string) {
  cpSync(join(FIXTURE, ".pi"), agentDir, { recursive: true });
  cpSync(join(FIXTURE, "sentinel"), join(agentDir, "../sentinel"), { recursive: true });
  cpSync(join(FIXTURE, ".agents"), join(base, ".agents"), { recursive: true });
  cpSync(join(FIXTURE, "AGENTS.md"), join(agentDir, "AGENTS.md"));
  cpSync(join(FIXTURE, "CLAUDE.md"), join(agentDir, "CLAUDE.md"));
}

const sysText = (req: any) =>
  req.messages.filter((m: any) => m.role === "system" || m.role === "developer").map((m: any) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content))).join("\n");

async function run(opts: { cwd: string; turns: ScriptedTurn[]; contextFiles?: ContextFile[]; extensionFactories?: ((api: pi.ExtensionAPI) => void)[] }) {
  const server = await startFakeOpenAIServer(opts.turns);
  try {
    writeFileSync(p("model/models.json"), JSON.stringify(fakeModelsJson(server.baseUrl)));
    const restricted = await createRestrictedResourceLoader({
      scratchDir: p("scratch"), contextFiles: opts.contextFiles ?? CALLER, extensionFactories: opts.extensionFactories ?? [],
    });
    const modelRuntime = await pi.ModelRuntime.create({ authPath: p("model/auth.json"), modelsPath: p("model/models.json") });
    const model = modelRuntime.getModel("fake", "fake-model")!;
    const { session } = await pi.createAgentSession({
      cwd: opts.cwd, agentDir: p("scratch"), modelRuntime, model, resourceLoader: restricted.loader, settingsManager: restricted.settingsManager,
      sessionManager: pi.SessionManager.inMemory(opts.cwd),
    });
    await session.bindExtensions({});
    await session.prompt("go");
    session.dispose();
    expect(server.errors).toEqual([]);
    expect(server.requests.length).toBe(opts.turns.length); // cacheWarming=off: no extra requests
    return { restricted, requests: server.requests as any[] };
  } finally {
    await server.close();
  }
}
const TEXT: ScriptedTurn[] = [{ kind: "text", chunks: ["ok"] }];

describe.sequential("restricted resource loader", () => {
  it("caller rules appear in the first request, same-named rules carry source labels; loadedContextFiles reads back from pi and sha256 matches request content", async () => {
    hostileProject(p("repo"));
    const { restricted, requests } = await run({ cwd: p("repo"), turns: TEXT });
    const s = sysText(requests[0]);
    // systemPrompt:"" only skips SYSTEM.md discovery; pi's default base prompt is still present
    expect(s).toContain("You are a coding assistant running inside pi");
    expect(s.length).toBeGreaterThan(CALLER.reduce((n, f) => n + f.content.length, 0) + 200);
    for (const f of CALLER) {
      expect(s).toContain(`/${f.repo}/${f.path}`);
      expect(s).toContain(f.content); // the hashed content is actually in the request
    }
    expect(restricted.loadedContextFiles()).toEqual(CALLER.map((f) => ({ repo: f.repo, path: f.path, sourceCommit: f.sourceCommit, sha256: sha(f.content) })));
    expect(JSON.stringify(requests)).not.toContain("HOSTILE_");
  });

  it("throws when two input files have the same source label", async () => {
    await expect(createRestrictedResourceLoader({ scratchDir: p("scratch"), contextFiles: [CALLER[0], CALLER[0]], extensionFactories: [] })).rejects.toThrow(/duplicate/);
  });

  it("throws when a label held by pi does not map back to an input file, without fabricating an entry", async () => {
    const { restricted } = await run({ cwd: p("repo"), turns: TEXT });
    const real = restricted.loader.getAgentsFiles();
    vi.spyOn(restricted.loader, "getAgentsFiles").mockReturnValue({ agentsFiles: [...real.agentsFiles, { path: "/ghost/AGENTS.md", content: "x" }] });
    expect(() => restricted.loadedContextFiles()).toThrow(/ghost/);
  });

  const SCENARIOS: Record<string, () => void> = {
    // the session cwd itself is the hostile repo (also switch the process cwd there to catch loader cwd: process.cwd())
    worktree: () => { hostileProject(p("repo")); process.chdir(p("repo")); },
    ancestor: () => hostileProject(root),
    user: () => {
      process.env.HOME = p("home");
      process.env.PI_CODING_AGENT_DIR = p("envagent");
      hostileUser(p("home"), p("home/.pi/agent"));
      hostileUser(p("home"), p("envagent"));
    },
    // the loader's own discovery roots: scratch as cwd (project layout) / as agentDir (user layout)
    "scratch-project": () => hostileProject(p("scratch")),
    "scratch-agentdir": () => hostileUser(root, p("scratch")),
    // a git repo above scratch, containing .agents/skills
    "git-above-scratch": () => {
      cpSync(join(FIXTURE, ".agents"), p(".agents"), { recursive: true });
      execFileSync("git", ["init", "-q"], { cwd: root });
    },
  };

  describe.each(Object.keys(SCENARIOS))("hostile resources in %s", (where) => {
    beforeEach(() => SCENARIOS[where]());

    it("does not load rules/extensions/skills/prompts/system prompt overrides", async () => {
      const { restricted, requests } = await run({ cwd: p("repo"), turns: TEXT });
      const l = restricted.loader;
      expect(readdirSync(p("markers"))).toEqual([]); // no loading side effects happened
      expect(l.getSkills().skills).toEqual([]);
      expect(l.getPrompts().prompts).toEqual([]);
      expect(l.getExtensions().extensions).toEqual([]);
      expect(l.getSystemPromptSource()).toBeUndefined();
      expect(l.getSystemPrompt()).toBeUndefined();
      expect(l.getAppendSystemPrompt()).toEqual([]);
      expect(l.getAgentsFiles().agentsFiles.map((f) => f.path).sort()).toEqual(["/alpha/AGENTS.md", "/beta/AGENTS.md"]);
      expect(JSON.stringify(requests)).not.toContain("HOSTILE_");
    });
  });

  it("settings behavior does not take effect: session cwd and loader discovery roots both hostile, and no tools passed", async () => {
    hostileProject(p("repo"));
    hostileProject(p("scratch"));
    hostileUser(root, p("scratch"));
    writeFileSync(p("repo/cwd-marker.txt"), "CWD_MARKER_CONTENT\n");
    const { restricted, requests } = await run({
      cwd: p("repo"),
      turns: [{ kind: "toolCall", name: "bash", args: { command: "pwd; cat cwd-marker.txt" }, id: "call_1" }, { kind: "text", chunks: ["done"] }],
    });
    expect(restricted.settingsManager.isProjectTrusted()).toBe(false);
    expect(restricted.settingsManager.getCacheWarmingMode()).toBe("off");
    expect(restricted.settingsManager.getDefaultTools()).toBeUndefined();
    const names = requests[0].tools.map((t: any) => t.function.name);
    expect(names).not.toEqual(["ls"]);
    expect(names).toContain("bash");
    const toolMsg = JSON.stringify(requests[1].messages.find((m: any) => m.role === "tool"));
    expect(toolMsg).toContain(p("repo")); // built-in tool cwd is the session cwd
    expect(toolMsg).toContain("CWD_MARKER_CONTENT");
    expect(toolMsg).not.toContain("HOSTILE_SHELL_PREFIX");
    expect(JSON.stringify(requests)).not.toContain("HOSTILE_");
  });

  it("explicit platform extensions still run and can intercept tool_call", async () => {
    const seen: string[] = [];
    const factory = (api: pi.ExtensionAPI) => {
      writeFileSync(p("markers/platform-ext"), "x");
      api.on("tool_call", async (e) => void seen.push(e.toolName));
    };
    await run({
      cwd: p("repo"), extensionFactories: [factory],
      turns: [{ kind: "toolCall", name: "bash", args: { command: "pwd" }, id: "call_1" }, { kind: "text", chunks: ["done"] }],
    });
    expect(existsSync(p("markers/platform-ext"))).toBe(true);
    expect(seen).toEqual(["bash"]);
  });

  it("control: pi's default loader does load the same hostile tree (proves the fixture is detectable)", async () => {
    hostileProject(p("repo"));
    process.env.HOME = p("home");
    process.env.PI_CODING_AGENT_DIR = p("envagent");
    hostileUser(p("home"), p("envagent"));
    const settingsManager = pi.SettingsManager.create(p("repo"), p("envagent"));
    const loader = new pi.DefaultResourceLoader({ cwd: p("repo"), agentDir: p("envagent"), settingsManager });
    await loader.reload();
    expect(readdirSync(p("markers")).sort()).toEqual(["ext-marker-loaded", "ext-sentinel-loaded"]);
    expect(loader.getSystemPrompt()).toContain("HOSTILE_SYSTEM_MD");
    expect(loader.getAppendSystemPrompt().join()).toContain("HOSTILE_APPEND_MD");
    expect(JSON.stringify(loader.getAgentsFiles())).toContain("HOSTILE_AGENTS_MD");
    const skills = JSON.stringify(loader.getSkills().skills.map((s) => s.description));
    for (const m of ["HOSTILE_SKILL_PI", "HOSTILE_SKILL_AGENTS", "HOSTILE_SKILL_SENTINEL"]) expect(skills).toContain(m);
    const prompts = JSON.stringify(loader.getPrompts().prompts.map((s) => s.description));
    for (const m of ["HOSTILE_PROMPT_PI", "HOSTILE_PROMPT_SENTINEL"]) expect(prompts).toContain(m);
  });
});
