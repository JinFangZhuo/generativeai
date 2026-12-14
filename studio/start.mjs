import { spawn } from "node:child_process";
import { resolve } from "node:path";
const url = "http://127.0.0.1:5198/";
async function ready() {
  try {
    const res = await fetch(url + "api/info", { signal: AbortSignal.timeout(800) });
    const data = await res.json();
    return res.ok && resolve(data.root) === resolve(import.meta.dirname, "..");
  } catch {
    return false;
  }
}
let child;
if (!(await ready())) {
  child = spawn(process.execPath, [resolve(import.meta.dirname, "server.mjs")], {
    stdio: "inherit",
    windowsHide: true,
  });
  for (let i = 0; i < 45 && child.exitCode === null; i++) {
    await new Promise((r) => setTimeout(r, 500));
    if (await ready()) break;
  }
}
if (!(await ready())) {
  child?.kill();
  throw new Error("ForgePilot unavailable. Check local ports 5197 and 5198 and the root dependencies.");
}
console.log(url);
if (process.platform === "win32")
  spawn("rundll32.exe", ["url.dll,FileProtocolHandler", url], { windowsHide: true, stdio: "ignore" }).unref();
