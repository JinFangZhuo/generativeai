// Read-only probe: verifies the boundary conclusions in state-machine.md. Imports the installed pi 1.5.1 directly.
import { readdirSync } from "node:fs";
const pnpm = new URL("../../node_modules/.pnpm/", import.meta.url).pathname; // after running pnpm install at the repo root
const P = pnpm + readdirSync(pnpm).find((d) => d.startsWith("@earendil-works+pi-agent-core@1.5.1")) + "/node_modules/@earendil-works";
const { Agent } = await import(P + "/pi-agent-core/dist/index.js");
const ai = await import(P + "/pi-ai/dist/index.js");
const { createFauxCore, fauxAssistantMessage, fauxToolCall, fauxText } = ai;

const u = (t) => ({ role: "user", content: [{ type: "text", text: t }], timestamp: 0 });
const texts = (ctx) => ctx.messages.filter(m => m.role === "user").map(m => typeof m.content === "string" ? m.content : m.content.map(c => c.text).join(""));
function deferred() { let r; const p = new Promise(x => r = x); return { p, resolve: r }; }

function setup(opts = {}) {
  const faux = createFauxCore({});
  const requests = [];
  const streamFn = (model, ctx, o) => { requests.push({ users: texts(ctx), aborted: !!o?.signal?.aborted }); return faux.streamSimple(model, ctx, o); };
  const gate = opts.gate;
  const tool = { name: "t", description: "t", parameters: { type: "object", properties: {} },
    execute: async (id, args, signal) => { if (gate) await gate(id, signal); return { content: [{ type: "text", text: "ok" }], details: {} }; } };
  const agent = new Agent({ streamFn, initialState: { model: faux.getModel(), tools: [tool] }, ...opts.agent });
  return { agent, faux, requests };
}
const tc = (n) => fauxAssistantMessage(Array.from({ length: n }, (_, i) => fauxToolCall("t", {}, { id: "c" + Math.random() })), { stopReason: "toolUse" });
const txt = (s) => fauxAssistantMessage(s);
const log = (name, x) => console.log(name, JSON.stringify(x));

// A idle steer, then prompt
{ const { agent, faux, requests } = setup(); faux.setResponses([txt("a"), txt("b")]);
  agent.steer(u("S")); await agent.prompt("P"); log("A idle-steer-then-prompt", requests); }

// B steer during a streaming text-only turn -> one extra turn
{ const { agent, faux, requests } = setup(); const d = deferred();
  faux.setResponses([async () => { agent.steer(u("S")); return txt("a"); }, txt("b")]);
  await agent.prompt("P"); log("B steer-during-text-stream", { requests, queued: agent.hasQueuedMessages() }); }

// C steer in an agent_end listener -> silently stays in the queue
{ const { agent, faux, requests } = setup(); faux.setResponses([txt("a")]);
  agent.subscribe(async (e) => { if (e.type === "agent_end") agent.steer(u("LATE")); });
  await agent.prompt("P"); log("C steer-in-agent_end", { requests, queued: agent.hasQueuedMessages(), isStreaming: agent.state.isStreaming, peek: agent.peekQueuedMessages().map(m=>m.content[0].text) }); }

// D abort during streaming -> steer stays in the queue
{ const { agent, faux, requests } = setup({}); faux.setResponses([async () => { agent.steer(u("S")); agent.abort(); return txt("a"); }, txt("b")]);
  await agent.prompt("P"); log("D abort-during-stream", { requests, queued: agent.hasQueuedMessages(), last: agent.state.messages.at(-1).stopReason }); }

// E steer + abort during tool execution -> steer is dequeued, written to the record, and appears in an aborted request
{ let agentRef; const { agent, faux, requests } = setup({ gate: async () => { agentRef.steer(u("S")); agentRef.abort(); } }); agentRef = agent;
  faux.setResponses([tc(2), txt("b")]);
  await agent.prompt("P"); log("E abort-during-tools", { requests, queued: agent.hasQueuedMessages(), transcriptUsers: texts({messages: agent.state.messages}), last: agent.state.messages.at(-1).stopReason }); }

// F finishTurn end -> stays in the queue
{ const { agent, faux, requests } = setup({ agent: { finishTurn: async () => ({ action: "end" }) } });
  faux.setResponses([async () => { agent.steer(u("S")); return tc(1); }, txt("b")]);
  await agent.prompt("P"); log("F finishTurn-end", { requests, queued: agent.hasQueuedMessages() }); }

// G 3 steers during parallel tools: one-at-a-time vs all
for (const mode of ["one-at-a-time", "all"]) {
  let agentRef; let n = 0;
  const { agent, faux, requests } = setup({ agent: { steeringMode: mode }, gate: async () => { if (n++ === 0) { agentRef.steer(u("S1")); agentRef.steer(u("S2")); agentRef.steer(u("S3")); } } }); agentRef = agent;
  faux.setResponses([tc(3), txt("x"), txt("y"), txt("z")]);
  await agent.prompt("P"); log("G parallel-tools " + mode, { requests, queued: agent.hasQueuedMessages() });
}

// H idle steer + reset -> cleared without notification
{ const { agent } = setup(); agent.steer(u("S")); agent.reset(); log("H reset", { queued: agent.hasQueuedMessages() }); }

// I leftover steer + continue() (last message is assistant) -> steer sent as the prompt
{ const { agent, faux, requests } = setup(); faux.setResponses([txt("a"), txt("b")]);
  agent.subscribe(async (e) => { if (e.type === "agent_end" && requests.length === 1) agent.steer(u("LATE")); });
  await agent.prompt("P"); await agent.continue(); log("I continue-delivers-leftover", { requests, queued: agent.hasQueuedMessages() }); }

// J under one-at-a-time, peekQueuedMessages sees only one
{ const { agent } = setup(); agent.steer(u("S1")); agent.steer(u("S2")); log("J peek-one-at-a-time", agent.peekQueuedMessages().map(m=>m.content[0].text)); }

// K steer during prepareNextTurn, with one already taken at line 191 (all mode) -> the newly arrived one is not in this request
{ let agentRef; let first = true;
  const { agent, faux, requests } = setup({ agent: { steeringMode: "all", prepareNextTurn: async () => { if (first) { first = false; agentRef.steer(u("DURING_PREP")); } } },
    gate: async () => { if (requests.length === 1) agentRef.steer(u("S1")); } }); agentRef = agent;
  faux.setResponses([tc(1), txt("x"), txt("y")]);
  await agent.prompt("P"); log("K steer-during-prepareNextTurn(all)", { requests, queued: agent.hasQueuedMessages() }); }

// L the default convertToLlm drops steers with a custom role
{ const { agent, faux, requests } = setup(); const seen = [];
  const s2 = (m, ctx, o) => { seen.push(ctx.messages.map(x => x.role)); return faux.streamSimple(m, ctx, o); };
  agent.streamFunction = s2; faux.setResponses([txt("a")]);
  agent.steer({ role: "custom-note", content: "S", timestamp: 0 }); await agent.prompt("P");
  log("L custom-role-steer", { roles: seen, transcriptRoles: agent.state.messages.map(m => m.role) }); }
