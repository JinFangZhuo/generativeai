import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error plain JS script, no type declarations
import { checkPiPinned } from "../../scripts/check-pi-pinned.mjs";

const PI = "@earendil-works/pi-coding-agent";
const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

type Json = Record<string, unknown>;
interface Opts {
  rootPkg?: Json;
  runnerDeps?: Record<string, string>;
  workspaceYaml?: string;
  lockVersion?: string;
  lockSpecifier?: string;
  lockRaw?: string;
  extraFiles?: Record<string, string>;
}

// Build a valid workspace in a temp dir, then override per test case.
function fixture(o: Opts = {}): string {
  const root = mkdtempSync(join(tmpdir(), "pi-pin-"));
  dirs.push(root);
  const w = (p: string, c: string) => {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), c);
  };
  w("package.json", JSON.stringify(o.rootPkg ?? { name: "root", private: true }));
  w("pnpm-workspace.yaml", o.workspaceYaml ?? "packages:\n  - packages/*\n");
  w("packages/engine-protocol/package.json", JSON.stringify({ name: "@forgepilot/engine-protocol" }));
  w(
    "packages/engine-runner/package.json",
    JSON.stringify({ name: "@forgepilot/engine-runner", dependencies: o.runnerDeps ?? { [PI]: "1.5.1" } }),
  );
  const v = o.lockVersion ?? "1.5.1";
  w(
    "pnpm-lock.yaml",
    o.lockRaw ??
      `lockfileVersion: '9.0'\nimporters:\n  packages/engine-runner:\n    dependencies:\n      '${PI}':\n        specifier: ${o.lockSpecifier ?? "1.5.1"}\n        version: ${v}\n`,
  );
  for (const [p, c] of Object.entries(o.extraFiles ?? {})) w(p, c);
  return root;
}

const problems = (o?: Opts) => checkPiPinned(fixture(o)).problems.join("\n");

describe("checkPiPinned", () => {
  it("valid workspace passes", () => {
    expect(checkPiPinned(fixture())).toEqual({ ok: true, problems: [] });
  });

  it.each(["^1.5.1", "~1.5.1", "1.5.x", "latest", ">=1.5.1", "*"])("non-exact version %s fails", (spec) => {
    const r = checkPiPinned(fixture({ runnerDeps: { [PI]: spec } }));
    expect(r.ok).toBe(false);
    expect(r.problems.join("\n")).toContain(PI);
  });

  it("exact version other than 1.5.1 fails", () => {
    expect(problems({ runnerDeps: { [PI]: "1.5.0" } })).toContain("1.5.1");
  });

  it.each([
    "git+https://github.com/earendil-works/pi.git",
    "github:earendil-works/pi",
    "file:../pi",
    "link:../pi",
    "npm:other-pkg@1.5.1",
    "https://example.com/pi.tgz",
    "workspace:*",
  ])("alternative source %s fails", (spec) => {
    expect(checkPiPinned(fixture({ runnerDeps: { [PI]: spec } })).ok).toBe(false);
  });

  it("root package.json pnpm.patchedDependencies targeting pi fails", () => {
    const p = problems({ rootPkg: { name: "r", pnpm: { patchedDependencies: { [`${PI}@1.5.1`]: "patches/pi.patch" } } } });
    expect(p).toContain("patchedDependencies");
  });

  it("pnpm-workspace.yaml patchedDependencies fails", () => {
    const p = problems({ workspaceYaml: `packages:\n  - packages/*\npatchedDependencies:\n  '${PI}@1.5.1': patches/pi.patch\n` });
    expect(p).toContain("patchedDependencies");
  });

  it("overrides redirecting pi fails (root pnpm.overrides and workspace overrides)", () => {
    expect(problems({ rootPkg: { name: "r", pnpm: { overrides: { [PI]: "file:../pi" } } } })).toContain("overrides");
    expect(problems({ rootPkg: { name: "r", overrides: { [PI]: "1.6.0" } } })).toContain("overrides");
    expect(problems({ workspaceYaml: `packages:\n  - packages/*\noverrides:\n  '${PI}': 1.6.0\n` })).toContain("overrides");
  });

  it("lockfile resolved version mismatch fails", () => {
    expect(problems({ lockVersion: "1.5.0" })).toContain("pnpm-lock.yaml");
  });

  it("missing lockfile fails", () => {
    const root = fixture();
    rmSync(join(root, "pnpm-lock.yaml"));
    expect(checkPiPinned(root).ok).toBe(false);
  });

  it("reports known vendored pi paths", () => {
    expect(problems({ extraFiles: { "vendor/pi/package.json": JSON.stringify({ name: PI }) } })).toContain("vendor");
  });

  const FOUR = ["pi-coding-agent", "pi-agent-core", "pi-ai", "pi-mcp"].map((n) => `@earendil-works/${n}`);
  it.each(FOUR)("the four T24 packages: %s with a non-exact version fails, 1.5.1 passes", (name) => {
    expect(problems({ runnerDeps: { [PI]: "1.5.1", [name]: "^1.5.1" } })).toContain(name);
    const lock = `lockfileVersion: '9.0'\nimporters:\n  packages/engine-runner:\n    dependencies:\n` +
      [...new Set([PI, name])].map((n) => `      '${n}':\n        specifier: 1.5.1\n        version: 1.5.1\n`).join("");
    expect(checkPiPinned(fixture({ runnerDeps: { [PI]: "1.5.1", [name]: "1.5.1" }, lockRaw: lock })).ok).toBe(true);
  });

  it.each(["packages/pi-agent-core", "packages/pi-ai", "packages/pi-mcp"])("reports vendored path %s (reported whenever the directory exists, regardless of package name)", (dir) => {
    expect(problems({ extraFiles: { [`${dir}/README.md`]: "copy" } })).toContain(dir);
  });

  it("lockfile runner importer missing pi entry fails", () => {
    const p = problems({ lockRaw: "lockfileVersion: '9.0'\nimporters:\n  packages/engine-runner:\n    dependencies: {}\n" });
    expect(p).toContain("pnpm-lock.yaml");
  });

  it("lockfile missing importers fails", () => {
    expect(problems({ lockRaw: "lockfileVersion: '9.0'\n" })).toContain("pnpm-lock.yaml");
  });

  it("lockfile specifier not matching exact version fails", () => {
    expect(problems({ lockSpecifier: "^1.5.1" })).toContain("specifier");
  });

  it.each([`npm:${PI}@1.5.0`, `npm:${PI}@1.5.1`])("referencing pi under an alias key (%s) fails", (spec) => {
    expect(problems({ runnerDeps: { [PI]: "1.5.1", "pi-alt": spec } })).toContain("pi-alt");
  });

  describe("all pi subpackages (@earendil-works/pi-*)", () => {
    const AI = "@earendil-works/pi-ai";
    const lockWith = (pkgKey: string) =>
      `lockfileVersion: '9.0'\nimporters:\n  packages/engine-runner:\n    dependencies:\n      '${PI}':\n        specifier: 1.5.1\n        version: 1.5.1\npackages:\n  '${pkgKey}':\n    resolution: {integrity: x}\n`;

    it("pnpm.patchedDependencies targeting pi-agent-core fails", () => {
      const p = problems({ rootPkg: { name: "r", pnpm: { patchedDependencies: { "@earendil-works/pi-agent-core@1.5.1": "patches/x.patch" } } } });
      expect(p).toContain("patchedDependencies");
    });

    it("pnpm.overrides redirecting pi-ai fails", () => {
      expect(problems({ rootPkg: { name: "r", pnpm: { overrides: { [AI]: "file:../my-pi-ai" } } } })).toContain("overrides");
    });

    it("pi-ai version mismatch in lockfile packages fails (including peer suffix)", () => {
      expect(problems({ lockRaw: lockWith(`${AI}@1.4.0`) })).toContain("1.4.0");
      expect(problems({ lockRaw: lockWith(`${AI}@1.4.0(zod@3.25.76)`) })).toContain("1.4.0");
    });

    it("pi-ai@1.5.1 in lockfile packages (with peer suffix) passes", () => {
      expect(checkPiPinned(fixture({ lockRaw: lockWith(`${AI}@1.5.1(zod@3.25.76)`) })).ok).toBe(true);
    });

    it("direct dependency on pi-ai: ^1.5.1 fails, 1.5.1 passes", () => {
      expect(checkPiPinned(fixture({ runnerDeps: { [PI]: "1.5.1", [AI]: "^1.5.1" } })).ok).toBe(false);
      const lock = `lockfileVersion: '9.0'\nimporters:\n  packages/engine-runner:\n    dependencies:\n      '${PI}':\n        specifier: 1.5.1\n        version: 1.5.1\n      '${AI}':\n        specifier: 1.5.1\n        version: 1.5.1\n`;
      expect(checkPiPinned(fixture({ runnerDeps: { [PI]: "1.5.1", [AI]: "1.5.1" }, lockRaw: lock })).ok).toBe(true);
    });

    it("alias key referencing pi-ai fails", () => {
      expect(problems({ runnerDeps: { [PI]: "1.5.1", x: `npm:${AI}@1.5.0` } })).toContain('"x"');
    });

    it("workspace package named with @earendil-works/pi- prefix is treated as vendored", () => {
      const p = problems({ extraFiles: { "packages/fake/package.json": JSON.stringify({ name: AI }) } });
      expect(p).toContain("vendored");
    });
  });

  describe("workspace package paths come from pnpm-workspace.yaml", () => {
    const app = (spec: string) => ({ "apps/console/package.json": JSON.stringify({ name: "console", dependencies: { [PI]: spec } }) });

    it("pi version mismatch in an apps/* package fails", () => {
      const r = checkPiPinned(fixture({ workspaceYaml: "packages:\n  - packages/*\n  - apps/*\n", extraFiles: app("^1.0.0") }));
      expect(r.ok).toBe(false);
      expect(r.problems.join("\n")).toContain("apps/console/package.json");
    });

    it("exact directory without glob is checked", () => {
      const r = checkPiPinned(fixture({ workspaceYaml: "packages:\n  - packages/*\n  - apps/console\n", extraFiles: app("^1.0.0") }));
      expect(r.problems.join("\n")).toContain("apps/console/package.json");
    });

    it.each(["apps/**", "!apps/x", "apps/{a,b}", "a/*/b"])("unsupported pattern %s reports a problem (fail closed)", (pat) => {
      expect(problems({ workspaceYaml: `packages:\n  - packages/*\n  - '${pat}'\n` })).toContain(pat);
    });
  });
});
