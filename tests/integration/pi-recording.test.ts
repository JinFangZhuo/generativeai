import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { recordPiFixture } from "../../scripts/record-pi-fixtures.js";

const out = mkdtempSync(join(tmpdir(), "fp-rec-test-"));
afterAll(() => rmSync(out, { recursive: true, force: true }));

const FIXTURES = join(import.meta.dirname, "../fixtures/pi-events");
const FILES = { text: "text-only", tool: "tool-call-then-text", retry: "retry", "retry-drop": "retry-drop" } as const;
type Scenario = keyof typeof FILES;

function load(path: string): any[] {
  const raw = readFileSync(path, "utf8");
  // Redaction: must not contain the local temp dir, home dir, or real timestamps
  expect(raw).not.toContain(tmpdir());
  expect(raw).not.toContain(homedir());
  expect(raw).not.toMatch(/"timestamp":[1-9]/);
  return raw.trimEnd().split("\n").map((l) => JSON.parse(l));
}

const isText = (e: any) => e.type === "message_update" && e.assistantMessageEvent?.type === "text_delta";
const text = (es: any[]) => es.filter(isText).map((e) => e.assistantMessageEvent.delta).join("");

/** Event skeleton relevant to end detection; consecutive text deltas are merged into one "text". */
function skeleton(es: any[]): string[] {
  const s: string[] = [];
  for (const e of es) {
    const l = isText(e) ? "text"
      : e.type === "message_end" && e.message.stopReason === "error" ? "message_end:error"
      : e.type === "agent_end" ? `agent_end:${e.willRetry}`
      : e.type === "auto_retry_start" ? "auto_retry_start"
      : e.type === "auto_retry_end" ? `auto_retry_end:${e.success}`
      : e.type === "tool_execution_start" || e.type === "tool_execution_end" ? e.type
      : e.type === "agent_settled" ? `agent_settled:${e.aborted}`
      : null;
    if (l && !(l === "text" && s.at(-1) === "text")) s.push(l);
  }
  return s;
}

const checks: Record<Scenario, (es: any[]) => void> = {
  text(es) {
    expect(skeleton(es)).toEqual(["text", "agent_end:false", "agent_settled:false"]);
    expect(text(es)).toBe("Hello, world");
  },
  tool(es) {
    expect(skeleton(es)).toEqual(["tool_execution_start", "tool_execution_end", "text", "agent_end:false", "agent_settled:false"]);
    expect(es.find((e) => e.type === "tool_execution_start")).toMatchObject({ toolName: "read", args: { path: "hello.txt" } });
    const end = es.find((e) => e.type === "tool_execution_end");
    expect(end).toMatchObject({ toolName: "read", isError: false });
    expect(end.result.content[0].text).toBe("hello from fixture\n");
    expect(text(es)).toBe("The file says hello.");
  },
  retry(es) {
    // 0B.2 retry-ok: events continue after the intermediate agent_end{willRetry:true}; agent_settled is the final signal
    expect(skeleton(es)).toEqual([
      "message_end:error", "agent_end:true", "auto_retry_start", "text", "auto_retry_end:true", "agent_end:false", "agent_settled:false",
    ]);
    expect(es.find((e) => e.type === "auto_retry_start")).toMatchObject({ attempt: 1, delayMs: 20 });
    expect(text(es)).toBe("recovered");
  },
  "retry-drop"(es) {
    // 0B.2 stream-drop: deltas already emitted by the failed attempt are not retracted; the retry streams again from the start
    expect(skeleton(es)).toEqual([
      "text", "message_end:error", "agent_end:true", "auto_retry_start", "text", "auto_retry_end:true", "agent_end:false", "agent_settled:false",
    ]);
    expect(es.find((e) => e.type === "message_end" && e.message.stopReason === "error").message.errorMessage).toMatch(/^terminated/);
    const firstEnd = es.findIndex((e) => e.type === "agent_end");
    expect(text(es.slice(0, firstEnd))).toBe("partial-");
    expect(text(es)).toBe("partial-recovered");
    const last = es.findLast((e) => e.type === "agent_end").messages.at(-1);
    expect(last.content).toEqual([{ type: "text", text: "recovered" }]);
  },
};

describe.each(Object.keys(FILES) as Scenario[])("pi event samples: %s", (scenario) => {
  it("recorded live via real pi (fake server has no errors, request count equals scripted turns)", async () => {
    const path = join(out, `${scenario}.jsonl`);
    await recordPiFixture(scenario, path); // throws internally if errors is non-empty or the request count mismatches
    checks[scenario](load(path));
  });

  it("samples in the repo satisfy the same assertions", () => {
    checks[scenario](load(join(FIXTURES, `${FILES[scenario]}.jsonl`)));
  });
});
