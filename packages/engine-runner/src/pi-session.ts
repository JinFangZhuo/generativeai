import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { createAgentSession, SessionManager, VERSION, type AgentSession } from "@earendil-works/pi-coding-agent";
import type { RunSnapshot, StartTask } from "@forgepilot/engine-protocol";
import type { createInterceptCoordinator } from "./intercept-coordinator.js";
import { createInterceptExtension } from "./intercept-extension.js";
import { loadModelRuntime } from "./model-config.js";
import { createRestrictedResourceLoader } from "./restricted-resource-loader.js";

/** pi 1.5.1 built-in tool names (allToolNames in dist/core/tools/index.js, not exported from the package root; a test compares them to catch drift) */
export const PI_BUILTIN_TOOLS: readonly string[] = ["read", "bash", "powershell", "edit", "write", "grep", "find", "ls"];

export type ThinkingLevel = NonNullable<NonNullable<Parameters<typeof createAgentSession>[0]>["thinkingLevel"]>;
// Record makes typecheck fail when pi's ThinkingLevel gains or loses members (pi does not export the level list)
const THINKING: Record<ThinkingLevel, true> = { off: true, minimal: true, low: true, medium: true, high: true, xhigh: true, max: true };
/** pi 1.5.1 thinking level names (engine.md thinking levels); runner --thinking accepts only these */
export const PI_THINKING_LEVELS = Object.keys(THINKING) as ThinkingLevel[];

const inside = (root: string, p: string) => { const r = relative(root, p); return r === "" || (r !== ".." && !r.startsWith(".." + sep) && !isAbsolute(r)); };

/** sessionDir must be a relative path under sessionsRoot; returns the validated absolute directory (not yet created). */
function resolveSessionDir(sessionsRoot: string, sessionDir: string): string {
  const fail = (why: string) => new Error(`sessionDir ${why}: ${sessionDir}`);
  if (isAbsolute(sessionDir)) throw fail("must be relative to sessionsRoot");
  mkdirSync(sessionsRoot, { recursive: true });
  const realRoot = realpathSync(sessionsRoot);
  const target = resolve(realRoot, sessionDir);
  if (!inside(realRoot, target)) throw fail("escapes sessionsRoot");
  // The deepest existing ancestor must still be inside the root after resolving symlinks; new directories below it are created by us and cannot escape
  let existing = target;
  while (!existsSync(existing)) existing = dirname(existing);
  if (!inside(realRoot, realpathSync(existing))) throw fail("escapes sessionsRoot via symlink");
  return target;
}

export async function createPiSession(opts: {
  task: StartTask;
  modelsPath: string;
  workDir: string;
  scratchDir: string;
  sessionsRoot: string;
  /** Active built-in tools; undefined keeps pi's default. Names are validated by the caller (main.ts): pi silently ignores unknown names */
  tools?: string[];
  /** off when omitted; pi itself downgrades to off when the model entry does not support thinking (reasoning:false) */
  thinkingLevel?: ThinkingLevel;
  decide: ReturnType<typeof createInterceptCoordinator>["decide"];
  signal: AbortSignal;
}): Promise<{ session: AgentSession; snapshot: RunSnapshot }> {
  const { task } = opts;
  const sessionDir = task.sessionDir === undefined ? undefined : resolveSessionDir(opts.sessionsRoot, task.sessionDir);
  const modelRuntime = await loadModelRuntime(opts.modelsPath, opts.scratchDir);
  const model = modelRuntime.getModel(task.model.provider, task.model.id);
  if (!model) throw new Error(`model not found: ${task.model.provider}/${task.model.id}`);
  await modelRuntime.getAuth(model); // throws pi's explicit error here when a referenced env var is missing, instead of waiting for the first request

  const restricted = await createRestrictedResourceLoader({
    scratchDir: opts.scratchDir,
    contextFiles: task.contextFiles,
    extensionFactories: [createInterceptExtension(opts.decide, opts.signal)],
  });
  const { session } = await createAgentSession({
    cwd: opts.workDir, // only determines the working directory of built-in tools
    agentDir: opts.scratchDir,
    modelRuntime,
    model,
    thinkingLevel: opts.thinkingLevel ?? "off",
    tools: opts.tools,
    resourceLoader: restricted.loader,
    settingsManager: restricted.settingsManager, // must be passed explicitly: the default falls back to SettingsManager.create, which trusts project settings
    sessionManager: sessionDir ? SessionManager.create(opts.workDir, sessionDir) : SessionManager.inMemory(opts.workDir),
  });
  return {
    session,
    snapshot: { engine: { name: "pi", version: VERSION }, model: { provider: model.provider, id: model.id }, contextFiles: restricted.loadedContextFiles() },
  };
}
