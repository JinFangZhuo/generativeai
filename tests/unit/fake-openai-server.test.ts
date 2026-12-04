import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeModelsJson, startFakeOpenAIServer, type ScriptedTurn } from "../helpers/fake-openai-server.js";

type Fake = Awaited<ReturnType<typeof startFakeOpenAIServer>>;
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

async function start(turns: ScriptedTurn[]): Promise<Fake> {
  const s = await startFakeOpenAIServer(turns);
  cleanups.push(() => s.close());
  return s;
}

const post = (s: Fake, body: unknown = { messages: [] }, signal?: AbortSignal) =>
  fetch(`${s.baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });

interface Chunk {
  choices: Array<{ delta: { content?: string | null; tool_calls?: Array<{ index: number; id?: string; function?: { name?: string; arguments?: string } }> }; finish_reason: string | null }>;
  usage?: unknown;
}

/** Minimal SSE reader: parses data: lines like an OpenAI client, returning all JSON chunks and whether [DONE] was seen. */
async function readSse(res: Response): Promise<{ chunks: Chunk[]; done: boolean }> {
  const text = await res.text();
  const chunks: Chunk[] = [];
  let done = false;
  for (const block of text.split("\n\n")) {
    if (!block.startsWith("data: ")) continue;
    const data = block.slice(6);
    if (data === "[DONE]") done = true;
    else chunks.push(JSON.parse(data));
  }
  return { chunks, done };
}

describe("fake OpenAI server", () => {
  it("reassembles chunked text, ends with stop, usage chunk before [DONE]", async () => {
    const s = await start([{ kind: "text", chunks: ["pel", "i", "can"], chunkDelayMs: 5 }]);
    const res = await post(s);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const { chunks, done } = await readSse(res);
    expect(done).toBe(true);
    expect(chunks.flatMap((c) => c.choices.map((x) => x.delta.content ?? "")).join("")).toBe("pelican");
    const finish = chunks.filter((c) => c.choices[0]?.finish_reason);
    expect(finish.map((c) => c.choices[0].finish_reason)).toEqual(["stop"]);
    expect(chunks.at(-1)?.choices).toEqual([]);
    expect(chunks.at(-1)?.usage).toBeTruthy();
    expect(s.errors).toEqual([]);
  });

  it("fragmented tool call: first chunk has id/name, continuation chunks have empty id, args reassemble to the original JSON", async () => {
    const args = { path: "hello.txt", extra: "x".repeat(40) };
    const s = await start([{ kind: "toolCall", name: "read", args, id: "call_1" }]);
    const { chunks } = await readSse(await post(s));
    const calls = chunks.flatMap((c) => c.choices.flatMap((x) => x.delta.tool_calls ?? []));
    expect(calls.length).toBeGreaterThan(2);
    expect(calls[0]).toMatchObject({ index: 0, id: "call_1", function: { name: "read", arguments: "" } });
    expect(calls.slice(1).every((c) => c.id === "")).toBe(true);
    expect(JSON.parse(calls.map((c) => c.function?.arguments ?? "").join(""))).toEqual(args);
    expect(chunks.filter((c) => c.choices[0]?.finish_reason).map((c) => c.choices[0].finish_reason)).toEqual(["tool_calls"]);
    expect(s.errors).toEqual([]);
  });

  it("thinking content (qwen-compatible): sent first as reasoning_content deltas, then body or tool call; body excludes thinking", async () => {
    const s = await start([
      { kind: "text", reasoning: ["think", " it over"], chunks: ["ans", "wer"] },
      { kind: "toolCall", name: "read", args: { path: "a" }, reasoning: ["read first"] },
    ]);
    const deltas = (cs: Chunk[]) => cs.flatMap((c) => c.choices.map((x) => x.delta as { reasoning_content?: string; content?: string | null; tool_calls?: unknown }));
    const text = deltas((await readSse(await post(s))).chunks);
    expect(text.flatMap((d) => (d.reasoning_content ? [d.reasoning_content] : []))).toEqual(["think", " it over"]);
    expect(text.findIndex((d) => d.content)).toBeGreaterThan(text.findLastIndex((d) => d.reasoning_content));
    expect(text.map((d) => d.content ?? "").join("")).toBe("answer");
    const tool = deltas((await readSse(await post(s))).chunks);
    expect(tool[0]).toMatchObject({ reasoning_content: "read first" });
    expect(tool.findIndex((d) => d.tool_calls)).toBeGreaterThan(0);
    expect(s.errors).toEqual([]);
  });

  it("all-at-once tool call (Ollama shape) has a single tool chunk", async () => {
    const s = await start([{ kind: "toolCall", name: "read", args: { path: "a" }, style: "whole" }]);
    const { chunks } = await readSse(await post(s));
    const calls = chunks.flatMap((c) => c.choices.flatMap((x) => x.delta.tool_calls ?? []));
    expect(calls).toHaveLength(1);
    expect(calls[0].id).toBeTruthy();
    expect(JSON.parse(calls[0].function!.arguments!)).toEqual({ path: "a" });
    expect(s.errors).toEqual([]);
  });

  it("HTTP error: returns the scripted status code and JSON body, not counted as server errors", async () => {
    const s = await start([{ kind: "error", status: 429, body: { error: { message: "slow down" } } }]);
    const res = await post(s);
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: { message: "slow down" } });
    expect(s.requests).toHaveLength(1);
    expect(s.errors).toEqual([]);
  });

  it("mid-stream drop: destroys the connection after the given text chunks, no finish chunk or [DONE], not counted as server errors", async () => {
    const s = await start([{ kind: "drop", chunks: ["par", "tial-"], chunkDelayMs: 5 }]);
    const res = await post(s);
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let raw = "";
    let failure: unknown;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        raw += dec.decode(value);
      }
    } catch (e) {
      failure = e;
    }
    expect(failure).toBeInstanceOf(Error); // The connection was cut rather than ending normally
    expect(raw).not.toContain("[DONE]");
    const chunks: Chunk[] = raw.split("\n\n").filter((b) => b.startsWith("data: ")).map((b) => JSON.parse(b.slice(6)));
    expect(chunks.map((c) => c.choices[0]?.delta.content ?? "").join("")).toBe("partial-");
    expect(chunks.some((c) => c.choices[0]?.finish_reason || c.usage)).toBe(false);
    expect(s.requests).toHaveLength(1);
    await vi.waitFor(() => expect(s.stats.inFlight).toBe(0));
    expect(s.errors).toEqual([]);
  });

  it("records request bodies in arrival order; each request consumes one script entry", async () => {
    const s = await start([
      { kind: "text", chunks: ["one"] },
      { kind: "text", chunks: ["two"] },
    ]);
    await (await post(s, { n: 1 })).text();
    const second = await readSse(await post(s, { n: 2 }));
    expect(s.requests).toEqual([{ n: 1 }, { n: 2 }]);
    expect(second.chunks.map((c) => c.choices[0]?.delta.content ?? "").join("")).toBe("two");
    expect(s.errors).toEqual([]);
  });

  it("script exhausted: returns non-200 and records errors, does not reuse the last entry", async () => {
    const s = await start([{ kind: "text", chunks: ["only"] }]);
    await (await post(s)).text();
    const res = await post(s);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await res.text()).not.toContain("only");
    expect(s.errors).toHaveLength(1);
    expect(s.errors[0]).toMatch(/exhaust/i);
    s.errors.length = 0; // Expected error, already asserted
  });

  it("disconnect cleanup: after the client drops mid-stream the server stops writing and the handler exits before the script ends (observed before close)", async () => {
    const s = await start([{ kind: "text", chunks: Array.from({ length: 50 }, () => "x"), chunkDelayMs: 100 }]); // Full script runs about 5s
    const ac = new AbortController();
    const res = await post(s, { messages: [] }, ac.signal);
    const reader = res.body!.getReader();
    await reader.read(); // Disconnect after receiving at least one chunk
    ac.abort();
    await reader.read().catch(() => undefined);
    await new Promise((r) => setTimeout(r, 150)); // Give the server time to notice the disconnect
    const writesAfterAbort = s.stats.writes;
    await new Promise((r) => setTimeout(r, 400)); // If still writing at one chunk per 100ms, there would be at least 3 more chunks here
    expect(s.stats.writes).toBe(writesAfterAbort);
    expect(writesAfterAbort).toBeLessThan(10);
    expect(s.stats.inFlight).toBe(0);
    const t0 = Date.now();
    await s.close();
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(s.errors).toEqual([]);
  });

  it("hang: no response until the client aborts; recorded in aborted (by request index), server close does not count", async () => {
    const s = await start([{ kind: "text", chunks: ["a"] }, { kind: "hang" }, { kind: "hang" }]);
    await readSse(await post(s));
    const before = s.stats.writes;
    const ac = new AbortController();
    const pending = post(s, { messages: [] }, ac.signal).catch((e: Error) => e.name);
    await vi.waitFor(() => expect(s.requests).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 100));
    expect(s.stats.writes).toBe(before); // hang writes no chunks
    ac.abort();
    expect(await pending).toBe("AbortError");
    await vi.waitFor(() => expect(s.aborted).toEqual([1]));
    void post(s).catch(() => {});
    await vi.waitFor(() => expect(s.requests).toHaveLength(3));
    await s.close();
    expect(s.aborted).toEqual([1]);
    expect(s.errors).toEqual([]);
  });

  it("unexpected requests (other method or path) return 404 and are recorded in errors", async () => {
    const s = await start([]);
    const res = await fetch(`${s.baseUrl}/models`);
    expect(res.status).toBe(404);
    expect(s.errors).toHaveLength(1);
    expect(s.errors[0]).toContain("/models");
    expect(s.requests).toEqual([]);
    s.errors.length = 0; // Expected error, already asserted
  });

  it("fakeModelsJson produces provider fake / model fake-model", () => {
    const m = fakeModelsJson("http://127.0.0.1:1/v1") as any;
    expect(m.providers.fake).toMatchObject({ baseUrl: "http://127.0.0.1:1/v1", api: "openai-completions" });
    expect(m.providers.fake.apiKey).not.toMatch(/^[$!]/);
    expect(m.providers.fake.models.map((x: any) => x.id)).toEqual(["fake-model"]);
  });

  it("real pi 1.5.1 completes a text turn via the SDK using fakeModelsJson", async () => {
    const s = await start([{ kind: "text", chunks: ["pel", "ican"] }]);
    const dir = mkdtempSync(join(tmpdir(), "fp-fake-pi-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const agentDir = join(dir, "agent");
    const cwd = join(dir, "work");
    mkdirSync(agentDir);
    mkdirSync(cwd);
    const modelsPath = join(agentDir, "models.json");
    writeFileSync(modelsPath, JSON.stringify(fakeModelsJson(s.baseUrl)));

    const pi: any = await import("@earendil-works/pi-coding-agent");
    const modelRuntime = await pi.ModelRuntime.create({ authPath: join(agentDir, "auth.json"), modelsPath });
    const model = modelRuntime.getModel("fake", "fake-model");
    expect(model).toBeTruthy();
    const settingsManager = pi.SettingsManager.inMemory({}, { projectTrusted: false });
    const resourceLoader = new pi.DefaultResourceLoader({
      cwd, agentDir, settingsManager,
      noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
      appendSystemPrompt: [],
    });
    await resourceLoader.reload({ resolveProjectTrust: async () => false });
    const { session } = await pi.createAgentSession({
      cwd, agentDir, modelRuntime, model, resourceLoader, settingsManager,
      sessionManager: pi.SessionManager.inMemory(cwd), tools: [],
    });
    let text = "";
    session.subscribe((e: any) => {
      if (e.type === "message_update" && e.assistantMessageEvent?.type === "text_delta") text += e.assistantMessageEvent.delta;
    });
    await session.prompt("say the word");
    session.dispose?.();
    expect(text).toBe("pelican");
    expect(s.requests).toHaveLength(1);
    expect((s.requests[0] as any).model).toBe("fake-model");
    expect(s.errors).toEqual([]);
  });
});
