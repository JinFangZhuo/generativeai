import { readFileSync } from "node:fs";
import type { Api, Model } from "@earendil-works/pi-ai";

type Entry = Partial<Model<Api>> & { id: string };
type Provider = Partial<Pick<Model<Api>, "api" | "baseUrl" | "compat">> & { apiKey?: string; models?: Entry[] };

/**
 * Reads models.json in pi format (the same file the earlier pi sessions read); defaults match pi 1.5.1's modelFromJson.
 * Keys come only from "$ENV" references or literal values. samplingParams is not read: sampling parameters are filled in by the model proxy, so both groups use the same settings (noted in T28).
 * shortcut: does not read pi's "!command" keys, headers, thinkingLevelMap, inputLimits or promptCache; no current config uses them, add them when needed.
 */
export function loadModel(modelsPath: string, provider: string, id: string): { model: Model<Api>; apiKey: string } {
  const p = (JSON.parse(readFileSync(modelsPath, "utf8")) as { providers?: Record<string, Provider> }).providers?.[provider];
  const m = p?.models?.find((x) => x.id === id);
  if (!p || !m) throw new Error(`model not found: ${provider}/${id}`);
  let apiKey = p.apiKey ?? "";
  if (apiKey.startsWith("$")) {
    const name = apiKey.slice(1);
    const v = process.env[name];
    if (v === undefined) throw new Error(`missing environment variable ${name} for provider ${provider}`);
    apiKey = v;
  }
  const api = m.api ?? p.api;
  const baseUrl = m.baseUrl ?? p.baseUrl;
  if (!api || !baseUrl) throw new Error(`invalid models config ${modelsPath}: ${provider}/${id} needs "api" and "baseUrl"`);
  const model: Model<Api> = {
    id, name: m.name ?? id, api, provider, baseUrl,
    reasoning: m.reasoning ?? false,
    input: m.input ?? ["text"],
    cost: m.cost ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: m.contextWindow ?? 128000,
    maxTokens: m.maxTokens ?? 16384,
    compat: { ...p.compat, ...m.compat } as Model<Api>["compat"],
  };
  return { model, apiKey };
}
