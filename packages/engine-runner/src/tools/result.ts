import type { AgentToolResult } from "@earendil-works/pi-agent-core";

/** Three tool result states (tools.md 1.1): when partial, the first line of the text is `[partial] <what is missing>`, written by the tool itself */
export type ToolStatus = "complete" | "partial" | "failed";

/** Every failure throws it (core convention "Throw on failure"): core passes message to the model as an isError tool result */
export class ToolError extends Error {}

export const toolResult = (status: Exclude<ToolStatus, "failed">, text: string, details: Record<string, unknown> = {}): AgentToolResult<Record<string, unknown>> => ({
  content: [{ type: "text", text }],
  details: { status, ...details },
});
