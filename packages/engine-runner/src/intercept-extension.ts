import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { createInterceptCoordinator } from "./intercept-coordinator.js";

// pi's tool_call hook: returning undefined allows, {block, reason} blocks; confirmation is awaited inside decide, not via pi's ui.confirm
export function createInterceptExtension(
  decide: ReturnType<typeof createInterceptCoordinator>["decide"],
  signal: AbortSignal,
): (pi: ExtensionAPI) => void {
  return (pi) => {
    pi.on("tool_call", async (e) => {
      const r = await decide({ callId: e.toolCallId, toolName: e.toolName, input: e.input }, signal);
      return r.decision === "allow" ? undefined : { block: true, reason: r.reason };
    });
  };
}
