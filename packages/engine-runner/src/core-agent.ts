import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { Agent, type AgentTool, type StreamFn, type ThinkingLevel } from "@earendil-works/pi-agent-core";
import { clampThinkingLevel, type AssistantMessage } from "@earendil-works/pi-ai";
import { streamSimple } from "@earendil-works/pi-ai/compat";
import type { RunSnapshot, StartTask } from "@forgepilot/engine-protocol";
import type { createInterceptCoordinator } from "./intercept-coordinator.js";
import { debugLog } from "./debug-log.js";
import { loadModel } from "./model-config.js";
import { withRetry } from "./model-request-retry.js";
import { createGrepRetriever } from "./retriever.js";
import { buildSystemPrompt } from "./system-prompt.js";
import { createBashTool } from "./tools/bash.js";
import { createEditTool } from "./tools/edit.js";
import { createReadTool } from "./tools/read.js";
import type { ToolRoots } from "./tools/roots.js";
import { createSearchTool } from "./tools/search.js";
import { createWriteTool } from "./tools/write.js";

export type { ThinkingLevel };
const CORE_VERSION: string = createRequire(import.meta.url)("@earendil-works/pi-agent-core/package.json").version;

const TOOLS = { read: createReadTool, edit: createEditTool, write: createWriteTool, bash: createBashTool, search: (roots: ToolRoots) => createSearchTool(createGrepRetriever(roots)) } satisfies Record<string, (roots: ToolRoots, processGroups: Set<number>) => AgentTool<any>>;
/** Tool list from tools.md (#18); runner --tools accepts only these names */
export const TOOL_NAMES = Object.keys(TOOLS) as (keyof typeof TOOLS)[];

// The Record makes typecheck fail when core's ThinkingLevel gains or loses a level (core does not export the list of levels)
const THINKING: Record<ThinkingLevel, true> = { off: true, minimal: true, low: true, medium: true, high: true, xhigh: true, max: true };
/** Thinking level names of core 1.5.1 (engine.md thinking levels); runner --thinking accepts only these */
export const THINKING_LEVELS = Object.keys(THINKING) as ThinkingLevel[];

export async function createCoreAgent(opts: {
  task: StartTask;
  modelsPath: string;
  roots: ToolRoots;
  /** Active tools; all when undefined. Names are validated by the caller (main.ts) */
  tools?: string[];
  /** off when not given; downgraded when the model entry does not support thinking (pi-ai clampThinkingLevel, same as pi) */
  thinkingLevel?: ThinkingLevel;
  decide: ReturnType<typeof createInterceptCoordinator>["decide"];
  signal: AbortSignal;
  extraTools?: AgentTool<any>[];
  /** Failed attempts that were retried (core emits no message_end for them); see model-request-retry.ts */
  onModelRetry: (failed: AssistantMessage, attempt: number) => void;
  /** Request observer wrapped outside the retry layer (steer delivery bookkeeping, steer-ledger.ts) */
  wrapStreamFn: (fn: StreamFn) => StreamFn;
}): Promise<{ agent: Agent; snapshot: RunSnapshot; killProcessGroups(): void }> {
  const { task, roots } = opts;
  if (task.sessionDir !== undefined) throw new Error("sessionDir is not_implemented: session storage arrives in T25"); // the runner already replies not_implemented first; this is a fallback
  const { model, apiKey } = loadModel(opts.modelsPath, task.model.provider, task.model.id);
  const names = opts.tools ?? TOOL_NAMES;
  const processGroups = new Set<number>(); // process groups started by tools during this run
  const tools = [...TOOL_NAMES.filter((n) => names.includes(n)).map((n) => TOOLS[n](roots, processGroups)), ...(opts.extraTools ?? [])];
  const agent = new Agent({
    streamFn: opts.wrapStreamFn(withRetry(streamSimple, opts.onModelRetry)),
    steeringMode: "all", // #8: steers that arrive before the same take-out point are sent together (the default one-at-a-time needs n more requests, and on a hard exit the rest stay silently in the queue)
    getApiKey: () => apiKey,
    initialState: {
      systemPrompt: buildSystemPrompt(roots, task.contextFiles),
      model,
      thinkingLevel: clampThinkingLevel(model, opts.thinkingLevel ?? "off") as ThinkingLevel,
      tools,
    },
    // The intercept hook only hands the decision to the caller and contains no rules (T24 acceptance 2); when the hook throws, core treats it as a tool failure (fail closed)
    beforeToolCall: async ({ toolCall, args }) => {
      const r = await opts.decide({ callId: toolCall.id, toolName: toolCall.name, input: args }, opts.signal);
      return r.decision === "allow" ? undefined : { block: true, reason: r.reason };
    },
  });
  const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
  return {
    agent,
    // Author 2026-11-29: "kill bash's whole process group when the run ends". Other errors do not interrupt the remaining groups; try them all, then throw the first.
    // ESRCH (group no longer exists) and EPERM count as finished: macOS returns EPERM for a group that was just SIGKILLed as a whole while its members are still zombies (measured: killing again 1 ms after the kill gave EPERM 11 times out of 20)
    // shortcut: does not track when the whole group has exited, so if the pgid is reused by the system during the run the wrong process gets killed; reuse within a run's duration is very unlikely, add a group liveness check if it becomes a problem
    killProcessGroups: () => {
      let first: { e: unknown } | undefined;
      for (const g of processGroups)
        try {
          process.kill(-g, "SIGKILL");
          debugLog(`killProcessGroups kill(-${g}) ok`);
        } catch (e) {
          const code = (e as NodeJS.ErrnoException).code;
          debugLog(`killProcessGroups kill(-${g}) ${code}`);
          if (code !== "ESRCH" && code !== "EPERM") first ??= { e };
        }
      if (first) throw first.e;
    },
    snapshot: {
      engine: { name: "pi-agent-core", version: CORE_VERSION },
      model: { provider: model.provider, id: model.id },
      // The same list that is put into the system prompt (T1 item 11: hash computed from the content actually used)
      contextFiles: task.contextFiles.map((f) => ({ repo: f.repo, path: f.path, sourceCommit: f.sourceCommit, sha256: sha256(f.content) })),
    },
  };
}
