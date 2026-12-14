import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Model } from "@earendil-works/pi-ai";

/**
 * Each script entry serves one POST /chat/completions, consumed in arrival order; once exhausted it errors instead of reusing entries.
 * reasoning: thinking deltas sent first as delta.reasoning_content (the shape of Bailian qwen thinking mode; pi 1.5.1 openai-completions parses them as thinking content items).
 */
export type ScriptedTurn =
  /** gate: the last text chunk is sent only after it resolves (deterministically lands a steer during this streamed reply) */
  | { kind: "text"; chunks: string[]; reasoning?: string[]; chunkDelayMs?: number; gate?: Promise<void> }
  /** Destroy the connection right after sending the text chunks: no finish chunk, usage, or [DONE]; used for "disconnect mid-reply" (0B.2 stream-drop) */
  | { kind: "drop"; chunks: string[]; chunkDelayMs?: number }
  | {
      kind: "toolCall";
      name: string;
      args: unknown;
      id?: string;
      reasoning?: string[];
      /** split: Bailian shape, first chunk carries id/name and continuation chunks have id ""; whole: Ollama shape, delivered all at once */
      style?: "split" | "whole";
      chunkDelayMs?: number;
    }
  /** gate: after receiving the request, the error is returned only after it resolves (deterministically lands a steer while this request is in flight) */
  | { kind: "error"; status: number; body?: unknown; gate?: Promise<void> }
  /** Never respond until the client aborts (recorded in aborted) or the server closes: deterministically observe "a request sent before cancel gets aborted" */
  | { kind: "hang" };

export interface FakeOpenAIServer {
  baseUrl: string;
  requests: unknown[];
  errors: string[];
  /** Sequence numbers (requests indices) of hang requests aborted by the client */
  aborted: number[];
  /** For observation: writes is the number of SSE chunks written, inFlight the number of POST handlers not yet finished */
  stats: { writes: number; inFlight: number };
  close(): Promise<void>;
}

const FRAGMENTS = 8; // Matches the Bailian fragment count observed in 0C.4

/** host defaults to localhost only; 0.0.0.0 lets a runner inside a container reach it (fake-openai-cli --host) */
export async function startFakeOpenAIServer(turns: ScriptedTurn[], host = "127.0.0.1"): Promise<FakeOpenAIServer> {
  const requests: unknown[] = [];
  const errors: string[] = [];
  const aborted: number[] = [];
  const stats = { writes: 0, inFlight: 0 };
  const closing = new AbortController(); // Wakes all pending delays on close()
  let next = 0;

  const sleep = (ms: number, signal: AbortSignal) =>
    new Promise<void>((done) => {
      if (!ms || signal.aborted) return done();
      const t = setTimeout(done, ms);
      signal.addEventListener("abort", () => { clearTimeout(t); done(); }, { once: true });
    });

  const waitGate = (gate: Promise<void> | undefined, signal: AbortSignal) =>
    gate && Promise.race([gate, new Promise<void>((done) => (signal.aborted ? done() : signal.addEventListener("abort", () => done(), { once: true })))]);

  const sendJson = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };

  const server = createServer((req, res) => {
    const gone = new AbortController(); // Client disconnected or server closed
    res.on("close", () => gone.abort());
    closing.signal.addEventListener("abort", () => gone.abort(), { once: true });

    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", async () => {
      stats.inFlight++;
      try {
        if (req.method !== "POST" || !req.url?.split("?")[0].endsWith("/chat/completions")) {
          const msg = `unexpected request: ${req.method} ${req.url}`;
          errors.push(msg);
          return sendJson(res, 404, { error: { message: msg } });
        }
        requests.push(JSON.parse(raw));
        const turn = turns[next++];
        if (!turn) {
          const msg = `script exhausted: request #${next} has no scripted turn`;
          errors.push(msg);
          return sendJson(res, 500, { error: { message: msg } });
        }
        if (turn.kind === "error") {
          await waitGate(turn.gate, gone.signal);
          return sendJson(res, turn.status, turn.body ?? { error: { message: "scripted error" } });
        }
        if (turn.kind === "hang") {
          const index = requests.length - 1;
          await new Promise((done) => (gone.signal.aborted ? done(0) : gone.signal.addEventListener("abort", done, { once: true })));
          if (!closing.signal.aborted) aborted.push(index);
          return;
        }
        await stream(res, turn, gone.signal);
      } catch (e) {
        errors.push(`handler failed: ${e instanceof Error ? e.message : String(e)}`);
        if (!res.headersSent) sendJson(res, 500, { error: { message: "fake server failure" } });
        else res.destroy();
      } finally {
        stats.inFlight--;
      }
    });
  });

  async function stream(res: ServerResponse, turn: Exclude<ScriptedTurn, { kind: "error" | "hang" }>, signal: AbortSignal) {
    const id = `chatcmpl-fake-${next}`;
    const base = { id, object: "chat.completion.chunk", created: 0, model: "fake-model", system_fingerprint: null };
    const choice = (delta: object, finish: string | null = null) => ({ ...base, usage: null, choices: [{ index: 0, delta, logprobs: null, finish_reason: finish }] });
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const send = (o: unknown) => !signal.aborted && (stats.writes++, res.write(`data: ${JSON.stringify(o)}\n\n`));
    const delay = turn.chunkDelayMs ?? 0;

    let finish: string;
    const reasoning = turn.kind === "drop" ? [] : (turn.reasoning ?? []);
    for (const [i, r] of reasoning.entries()) send(choice(i ? { reasoning_content: r } : { role: "assistant", content: null, reasoning_content: r }));
    if (turn.kind === "text" || turn.kind === "drop") {
      finish = "stop";
      for (const [i, c] of turn.chunks.entries()) {
        if (i) await sleep(delay, signal);
        if (turn.kind === "text" && i === turn.chunks.length - 1) await waitGate(turn.gate, signal);
        send(choice(i || reasoning.length ? { content: c } : { role: "assistant", content: c }));
      }
      // The empty write's callback fires only after earlier chunks are flushed; destroying directly would drop chunks in the cork buffer
      if (turn.kind === "drop") return void res.write("", () => res.destroy());
    } else {
      finish = "tool_calls";
      const id0 = turn.id ?? "call_fake_0";
      const json = JSON.stringify(turn.args);
      const call = (id: string, fn: object) => ({ role: "assistant", content: null, tool_calls: [{ index: 0, id, type: "function", function: fn }] });
      if (turn.style === "whole") {
        send(choice(call(id0, { name: turn.name, arguments: json })));
      } else {
        send(choice(call(id0, { name: turn.name, arguments: "" })));
        const size = Math.max(1, Math.ceil(json.length / FRAGMENTS));
        for (let i = 0; i < json.length; i += size) {
          await sleep(delay, signal);
          send(choice({ tool_calls: [{ index: 0, id: "", type: "function", function: { arguments: json.slice(i, i + size) } }] }));
        }
      }
    }
    send(choice({ content: "" }, finish));
    send({ ...base, choices: [], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
    if (!signal.aborted) res.write("data: [DONE]\n\n");
    res.end();
  }

  await new Promise<void>((ok) => server.listen(0, host, ok));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://${host}:${port}/v1`,
    requests,
    errors,
    aborted,
    stats,
    close: () =>
      new Promise<void>((ok) => {
        closing.abort();
        server.close(() => ok());
        server.closeAllConnections();
      }),
  };
}

/** A valid pi 1.5.1 models.json. All compat flags off: no store/developer role/reasoning_effort, keeping the request body minimal. */
export function fakeModelsJson(baseUrl: string): object {
  return {
    providers: {
      fake: {
        baseUrl,
        api: "openai-completions",
        apiKey: "fake-key",
        compat: { supportsStore: false, supportsDeveloperRole: false, supportsReasoningEffort: false },
        models: [{ id: "fake-model", reasoning: false, input: ["text"], contextWindow: 32768, maxTokens: 4096 }],
      },
    },
  };
}

/** pi-ai model object for the same model as fakeModelsJson, passed directly to core's Agent (not via models.json) */
export const fakeModel = (baseUrl: string): Model<"openai-completions"> => ({
  id: "fake-model", name: "fake-model", api: "openai-completions", provider: "fake", baseUrl,
  reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 32768, maxTokens: 4096,
  compat: { supportsStore: false, supportsDeveloperRole: false, supportsReasoningEffort: false },
});

/** Two-turn script: first the model calls bash to run cmd, then it ends with a text reply */
export const TOOL = (cmd: string): ScriptedTurn[] => [{ kind: "toolCall", name: "bash", args: { command: cmd }, id: "c1" }, { kind: "text", chunks: ["done"] }];
