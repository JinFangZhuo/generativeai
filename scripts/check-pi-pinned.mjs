// Verify pi is used unmodified at an exact version. Note: this script alone cannot prove S3 (it only checks known paths;
// renamed source copies are covered by the closing code review).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parse } from "yaml";

const PI_PREFIX = "@earendil-works/pi-"; // convention: all pi-* packages stay unmodified
const PI_VERSION = "1.5.1"; // shortcut: assumes all pi packages release in lockstep at one version; switch to a per-package map if they diverge.
// The four packages used by T24: pi-coding-agent (now only a root devDependency, used by tests and analysis scripts), pi-agent-core, pi-ai, pi-mcp (T24-7), all at PI_VERSION
const PI_PACKAGES = ["pi-coding-agent", "pi-agent-core", "pi-ai", "pi-mcp"];
const VENDORED = ["vendor/pi", "vendor/pi-mono", "third_party/pi", "external/pi", "pi", "packages/pi", ...PI_PACKAGES.map((n) => `packages/${n}`)];
const DEP_FIELDS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];

const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const readYaml = (p) => (existsSync(p) ? (parse(readFileSync(p, "utf8")) ?? {}) : {});
const hasPi = (obj) => Object.keys(obj ?? {}).some((k) => k.includes(PI_PREFIX));
const GLOB = /[*?{}[\]!()]/;

export function checkPiPinned(rootDir) {
  const problems = [];
  const ws = readYaml(join(rootDir, "pnpm-workspace.yaml"));
  const dirs = new Set(["."]);
  for (const pat of ws.packages ?? []) {
    const m = /^(.+)\/\*$/.exec(pat);
    if (m && !GLOB.test(m[1])) {
      const base = join(rootDir, m[1]);
      if (existsSync(base)) for (const d of readdirSync(base)) if (existsSync(join(base, d, "package.json"))) dirs.add(`${m[1]}/${d}`);
    } else if (!GLOB.test(pat)) {
      dirs.add(pat.replace(/\/$/, ""));
    } else {
      problems.push(`pnpm-workspace.yaml: unsupported packages pattern "${pat}", cannot confirm it contains no modified pi`);
    }
  }
  const manifests = [...dirs]
    .filter((d) => existsSync(join(rootDir, d, "package.json")))
    .map((d) => [d === "." ? "package.json" : `${d}/package.json`, join(rootDir, d, "package.json"), d]);

  const declaring = []; // [label, relDir] entries that declare pi; the lockfile must match each one
  for (const [label, path, relDir] of manifests) {
    const pkg = readJson(path);
    if (pkg.name?.startsWith(PI_PREFIX)) problems.push(`${label}: workspace package is named ${pkg.name}, suspected vendored copy`);
    for (const f of DEP_FIELDS) {
      for (const [k, v] of Object.entries(pkg[f] ?? {})) {
        if (!k.startsWith(PI_PREFIX)) {
          if (String(v).includes(PI_PREFIX)) problems.push(`${label}: "${k}" in ${f} references a pi package via alias`);
        } else {
          if (v !== PI_VERSION) problems.push(`${label}: ${k} in ${f} must be exact version ${PI_VERSION}, got "${v}"`);
          if (f !== "peerDependencies") declaring.push([label, relDir, k]);
        }
      }
    }
    if (hasPi(pkg.pnpm?.patchedDependencies)) problems.push(`${label}: pnpm.patchedDependencies must not include pi`);
    if (hasPi(pkg.pnpm?.overrides) || hasPi(pkg.overrides)) problems.push(`${label}: overrides must not redirect pi`);
  }

  if (hasPi(ws.patchedDependencies)) problems.push("pnpm-workspace.yaml: patchedDependencies must not include pi");
  if (hasPi(ws.overrides)) problems.push("pnpm-workspace.yaml: overrides must not redirect pi");

  const lockPath = join(rootDir, "pnpm-lock.yaml");
  if (!existsSync(lockPath)) {
    problems.push("pnpm-lock.yaml is missing");
  } else {
    const lock = readYaml(lockPath);
    if (hasPi(lock.patchedDependencies)) problems.push("pnpm-lock.yaml: patchedDependencies includes pi");
    if (hasPi(lock.overrides)) problems.push("pnpm-lock.yaml: overrides includes pi");
    const importers = lock.importers ?? {};
    for (const [label, relDir, name] of declaring) {
      const e = ["dependencies", "devDependencies", "optionalDependencies"].map((f) => importers[relDir]?.[f]?.[name]).find(Boolean);
      if (!e) {
        problems.push(`pnpm-lock.yaml: importer ${relDir} is missing the ${name} entry (declared in ${label})`);
        continue;
      }
      if (e.specifier !== PI_VERSION) problems.push(`pnpm-lock.yaml: importer ${relDir} has ${name} specifier "${e.specifier}", must be ${PI_VERSION}`);
      const resolved = String(e.version).replace(/\(.*$/, "");
      if (resolved !== PI_VERSION) problems.push(`pnpm-lock.yaml: importer ${relDir} resolves to ${name}@${resolved}, must be ${PI_VERSION}`);
    }
    for (const sec of ["packages", "snapshots"]) {
      for (const key of Object.keys(lock[sec] ?? {})) {
        const m = key.startsWith(PI_PREFIX) ? /^(.+?)@([^@(]+)/.exec(key) : null;
        if (m && m[2] !== PI_VERSION) problems.push(`pnpm-lock.yaml: ${m[1]} in ${sec} resolves to ${m[2]}, must be ${PI_VERSION}`);
      }
    }
  }

  for (const v of VENDORED) {
    if (existsSync(join(rootDir, v))) problems.push(`found suspected vendored pi path: ${v}`);
  }
  return { ok: problems.length === 0, problems };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { ok, problems } = checkPiPinned(resolve(import.meta.dirname, ".."));
  if (!ok) {
    console.error(problems.map((p) => `- ${p}`).join("\n"));
    process.exit(1);
  }
  console.log(`pi ${PI_VERSION} version pin check passed`);
}
