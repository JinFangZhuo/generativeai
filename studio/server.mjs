import { createServer, request } from "node:http";
import { readFileSync, readdirSync, createReadStream, statSync } from "node:fs";
import { extname, resolve } from "node:path";
import { spawn } from "node:child_process";
const here = import.meta.dirname,
  repo = resolve(here, "..");
const port = Number(process.env.FP_PORT || 5198),
  enginePort = Number(process.env.FP_ENGINE_PORT || 5197);
const files = new Map(readdirSync(resolve(here, "public")).map((n) => ["/" + n, resolve(here, "public", n)]));
files.set("/", files.get("/workbench.html"));
for (const name of ["styles.css", "app.js"]) files.set("/" + name, resolve(repo, "console/public", name));
const content = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".json": "application/json",
  ".patch": "text/plain",
  ".txt": "text/plain",
};
const host = "127.0.0.1";
let child;
async function checkEngine() {
  const res = await fetch("http://" + host + ":" + enginePort + "/api/info", {
    signal: AbortSignal.timeout(1800),
  });
  const info = await res.json();
  if (!res.ok || !info.root || resolve(info.root) !== repo) throw Error("Wrong backend");
}
try {
  await checkEngine();
} catch (err) {
  if (err.message === "Wrong backend") throw err;
  child = spawn(process.execPath, ["--import", "tsx", "console/server.ts", "--port", String(enginePort)], {
    cwd: repo,
    stdio: "inherit",
    windowsHide: true,
  });
  child.on("exit", () => process.exit(1));
  process.on("exit", () => child.kill());
  for (let attempt = 0; ; attempt++) {
    try {
      await checkEngine();
      break;
    } catch (error) {
      if (attempt >= 80 || error.message === "Wrong backend") throw error;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
}
const server = createServer((req, res) => {
  const fail = (code) => {
    res.writeHead(code);
    res.end();
  };
  if (![host + ":" + port, "localhost:" + port].includes(req.headers.host)) return fail(403);
  if (req.headers.origin && req.headers.origin !== "http://" + req.headers.host) return fail(403);
  const path = req.url.split("?")[0];
  if (path.startsWith("/api/")) {
    const upstream = request(
      { hostname: host, port: enginePort, path: req.url, method: req.method, headers: req.headers },
      (reply) => {
        res.writeHead(reply.statusCode, reply.headers);
        reply.pipe(res);
      },
    );
    upstream.on("error", () => {
      if (!res.headersSent) fail(502);
      else res.destroy();
    });
    res.on("close", () => upstream.destroy());
    return req.pipe(upstream);
  }
  if (req.method !== "GET") return fail(405);
  if (path === "/film.mp4") {
    const file = resolve(here, "../demo/ForgePilot_MyVoice_EN.mp4");
    let size;
    try {
      size = statSync(file).size;
    } catch {
      return fail(404);
    }
    const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || "");
    const start = m ? +m[1] : 0,
      end = m?.[2] ? Math.min(+m[2], size - 1) : size - 1;
    if ((req.headers.range && !m) || start > end) return fail(416);
    res.writeHead(m ? 206 : 200, {
      "Content-Type": "video/mp4",
      "Accept-Ranges": "bytes",
      "Content-Length": end - start + 1,
      ...(m ? { "Content-Range": "bytes " + start + "-" + end + "/" + size } : {}),
    });
    const stream = createReadStream(file, { start, end });
    res.on("close", () => stream.destroy());
    stream.on("error", () => res.destroy());
    return stream.pipe(res);
  }
  const file = files.get(path === "/console" ? "/index.html" : path);
  if (!file) return fail(404);
  res.writeHead(200, {
    "Content-Type": content[extname(file)] + "; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(readFileSync(file));
});
server.listen(port, host, () => console.log("ForgePilot Studio  http://127.0.0.1:" + port));
