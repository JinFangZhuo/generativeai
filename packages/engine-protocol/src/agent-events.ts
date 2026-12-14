import { z } from "zod";

export const RunSnapshotSchema = z.object({
  engine: z.object({ name: z.string(), version: z.string() }),
  model: z.object({ provider: z.string(), id: z.string() }),
  contextFiles: z.array(
    z.object({
      repo: z.string(),
      path: z.string(),
      sourceCommit: z.string(),
      sha256: z.string().regex(/^[0-9a-f]{64}$/),
    }),
  ),
});
export type RunSnapshot = z.infer<typeof RunSnapshotSchema>;

// Any JSON-serializable value (tool arguments/results are not assumed to be strings)
// The key must be present (any JSON value, including null); JSON parsing never yields undefined
const json: z.ZodType<unknown> = z.unknown().refine((v) => v !== undefined, "required");

export const StopReasonSchema = z.enum(["stop", "toolUse", "length", "error", "aborted"]);

export const ProgressEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("run.started"), snapshot: RunSnapshotSchema }),
  z.object({ type: z.literal("text.delta"), text: z.string() }),
  z.object({ type: z.literal("message.completed"), role: z.literal("assistant"), text: z.string() }),
  z.object({
    type: z.literal("model.request.finished"),
    stopReason: StopReasonSchema,
    // null = unknown (pi did not provide it, or all zeros); reasoning is a subset of output
    usage: z.object({ input: z.number(), output: z.number(), cacheRead: z.number(), cacheWrite: z.number(), reasoning: z.number() }).nullable(),
    errorMessage: z.string().optional(),
  }),
  z.object({ type: z.literal("tool.started"), callId: z.string(), toolName: z.string(), input: json }),
  z.object({ type: z.literal("tool.finished"), callId: z.string(), toolName: z.string(), isError: z.boolean(), output: json }),
  // Steer delivery report (engine.md 2.5), produced by the runner's bookkeeping
  z.object({ type: z.literal("steer.undelivered"), texts: z.array(z.string()).min(1), reason: z.enum(["queued", "no_response"]) }),
]);
export type ProgressEvent = z.infer<typeof ProgressEventSchema>;

export const TerminalEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("run.settled") }),
  z.object({ type: z.literal("run.failed"), reason: z.string() }),
  z.object({ type: z.literal("run.cancelled") }),
]);
export type TerminalEvent = z.infer<typeof TerminalEventSchema>;

export const AgentEventSchema = z.union([ProgressEventSchema, TerminalEventSchema]);
export type AgentEvent = ProgressEvent | TerminalEvent;

export type SequencedEvent = AgentEvent & { sessionId: string; seq: number; at: string };

export const SequencedEventSchema = z.intersection(
  AgentEventSchema,
  z.object({ sessionId: z.string().min(1), seq: z.number().int().positive(), at: z.string().datetime() }),
);
