// Eval model proxy (T2 plan Task 7, D1): task containers only attach to the internal network; model requests are forwarded through this proxy, and the API key lives only in the proxy process.
//
// Usage: node model-proxy.mjs
// Environment variables:
//   FP_PROXY_ROUTES  JSON: {"<route>": {"base": "https://.../v1", "keyEnv": "DASHSCOPE_API_KEY", "model": "<fixed model ID>",
//                    "params": {"temperature": 1.0, "top_p": 0.95}}} (params is optional; when forwarding it overrides these two fields in the request body:
//                    pi 1.5.1 does not send top_p, see T2 plan Task 7)
//   FP_PROXY_PORT    listen port, default 8080 (0 = random port, for tests)
//   FP_PROXY_HOST    listen address, default 0.0.0.0 (inside the container); set 127.0.0.1 when running on a dev machine so the LAN cannot borrow the key (T1 real run, ADR 022)
// Only POST /<route>/chat/completions is allowed; everything else is 404. Rewrites model, removes web-search parameters and non-function tools,
// drops the client authorization in favor of the route key; responses are streamed back as-is, unbuffered.
// stdout gets one JSON log line per request (no request content or key); stderr only gets startup info and startup errors.
// No third-party dependencies: runs directly in a node:24-slim container.
import { createServer } from "node:http";

const SEARCH_FIELDS = ["enable_search", "search_options", "web_search"];
const SAMPLING_FIELDS = [
  "temperature", "top_p", "top_k", "min_p", "max_tokens", "max_completion_tokens", "presence_penalty",
  "frequency_penalty", "repetition_penalty", "seed", "enable_thinking", "thinking_budget", "reasoning_effort",
];
// Hop-by-hop headers and headers invalidated by fetch decompression are not passed back to the client
const DROP_RESPONSE_HEADERS = new Set(["content-encoding", "content-length", "transfer-encoding", "connection", "keep-alive"]);
const MAX_BODY_BYTES = 32 * 1024 * 1024;
const PATH_RE = /^\/([^/]+)\/chat\/completions$/;

function fail(message) {
  process.stderr.write(`model-proxy: ${message}\n`);
  process.exit(2);
}

function loadRoutes() {
  let routes;
  try {
    routes = JSON.parse(process.env.FP_PROXY_ROUTES ?? "");
  } catch {
    fail("FP_PROXY_ROUTES is not valid JSON");
  }
  if (!routes || typeof routes !== "object" || Array.isArray(routes) || Object.keys(routes).length === 0) {
    fail("FP_PROXY_ROUTES must be a non-empty object");
  }
  const out = new Map();
  for (const [name, r] of Object.entries(routes)) {
    if (!r || typeof r.base !== "string" || typeof r.keyEnv !== "string" || typeof r.model !== "string") {
      fail(`route ${name}: base, keyEnv and model must be strings`);
    }
    const key = process.env[r.keyEnv];
    if (!key) fail(`route ${name}: environment variable ${r.keyEnv} is not set`);
    out.set(name, { url: `${r.base.replace(/\/+$/, "")}/chat/completions`, model: r.model, params: r.params ?? {}, key });
  }
  return out;
}

const routes = loadRoutes();

const log = (entry) => process.stdout.write(`${JSON.stringify(entry)}\n`);

function sendJson(res, status, message) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: { message } }));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) reject(Object.assign(new Error("too large"), { status: 413 }));
      else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/** Rewrite the request body: pin model, override sampling params with the route params, remove web-search params, keep only function tools (drop tools if none remain) */
function rewrite(body, model, params) {
  const out = { ...body, ...params, model };
  for (const f of SEARCH_FIELDS) delete out[f];
  if (Array.isArray(out.tools)) {
    const tools = out.tools.filter((t) => t && t.type === "function");
    if (tools.length) out.tools = tools;
    else delete out.tools;
  }
  return out;
}

async function handle(req, res) {
  const path = new URL(req.url ?? "/", "http://proxy").pathname;
  const name = PATH_RE.exec(path)?.[1];
  const route = name !== undefined ? routes.get(name) : undefined;
  const entry = { route: route ? name : null, status: 0 };

  if (!route || req.method !== "POST") {
    req.resume();
    sendJson(res, 404, "not found");
    return log({ ...entry, status: 404 });
  }

  let body;
  try {
    body = JSON.parse(await readBody(req));
  } catch (e) {
    const status = e?.status ?? 400;
    sendJson(res, status, status === 413 ? "request body too large" : "request body must be a JSON object");
    return log({ ...entry, status });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    sendJson(res, 400, "request body must be a JSON object");
    return log({ ...entry, status: 400 });
  }

  const forwarded = rewrite(body, route.model, route.params);
  entry.fields = Object.keys(body).sort();
  entry.sampling = Object.fromEntries(SAMPLING_FIELDS.filter((f) => f in forwarded).map((f) => [f, forwarded[f]]));

  // Abort the upstream request when the client disconnects (task cancelled) to avoid further generation and billing
  const ac = new AbortController();
  res.on("close", () => { if (!res.writableFinished) ac.abort(); });

  let upstream;
  try {
    upstream = await fetch(route.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: req.headers.accept ?? "*/*",
        authorization: `Bearer ${route.key}`,
      },
      body: JSON.stringify(forwarded),
      redirect: "manual", // Only forward to the configured upstream: return 3xx to the client as-is, never send the body to the Location host
      signal: ac.signal,
    });
  } catch {
    if (ac.signal.aborted) return log({ ...entry, status: 499 });
    sendJson(res, 502, "upstream unreachable");
    return log({ ...entry, status: 502 });
  }

  const headers = {};
  upstream.headers.forEach((v, k) => { if (!DROP_RESPONSE_HEADERS.has(k)) headers[k] = v; });
  res.writeHead(upstream.status, headers);
  res.flushHeaders();
  log({ ...entry, status: upstream.status });

  try {
    if (upstream.body) for await (const chunk of upstream.body) res.write(chunk);
    res.end();
  } catch {
    res.destroy(); // Upstream disconnected mid-stream or was aborted: disconnect the client so it sees an incomplete stream
  }
}

const server = createServer((req, res) => {
  handle(req, res).catch(() => {
    if (!res.headersSent) sendJson(res, 500, "proxy error");
    else res.destroy();
  });
});

server.listen(Number(process.env.FP_PROXY_PORT ?? 8080), process.env.FP_PROXY_HOST ?? "0.0.0.0", () => {
  process.stderr.write(`model-proxy listening on ${server.address().port}\n`);
});

for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => server.close(() => process.exit(0)));
