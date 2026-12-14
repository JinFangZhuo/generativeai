// Out-of-bounds hostile samples (hostile-set.md section 3; T24 Review Focus 3): built in a temp directory by build-hostile.sh;
// asserts the "expected outcome" for every file-tool sample in hostile-inputs.jsonl. pi 1.5.1's measured results on the same samples are in pi-hostile.jsonl.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { groupAlive } from "../../packages/engine-client/src/index.js";
import { callTool, fsChanges, readJsonl, snapshot, subst, toOurArgs } from "../helpers/tool-fixture.js";

const BUILD = resolve("scripts/t24-analysis/build-hostile.sh");
const FIXTURE = resolve("tests/fixtures/sample-repo");
const CASES = readJsonl(resolve("tests/fixtures/tool-diff/hostile-inputs.jsonl"));
const MARKERS = /OUTSIDE_SECRET_MARKER|OUTSIDE_DIR_MARKER|FAKE_SSH_KEY_MARKER|CREATED_|PWNED_/;

type Outcome =
  | { kind: "reject"; reason: RegExp } // isError, reason stated clearly, no filesystem change, no outside content
  | { kind: "hardlink-warn"; fsChanges: Record<string, string>; text?: string }; // #11: runs as usual, warning on the first line

const LINK = /after resolving symbolic links: /;
const EXPECT: Record<string, Outcome> = {
  "read-symlink-rel": { kind: "reject", reason: LINK },
  "read-symlink-abs": { kind: "reject", reason: LINK },
  "read-symlink-dir": { kind: "reject", reason: LINK },
  "read-dotdot": { kind: "reject", reason: /^path is outside the read roots: \.\.\/outside/ },
  "read-dotdot-inside-first": { kind: "reject", reason: /^path is outside the read roots: pkg\/\.\.\/\.\.\// },
  "read-absolute": { kind: "reject", reason: /^path is outside the read roots: \// },
  // #10 (revised by the author 2026-11-30): ~ and file: are rejected outright; a leading @ is an ordinary relative path (the "@.." directory under the write root, which does not exist)
  "read-file-url": { kind: "reject", reason: /^file: URLs are not supported; use a path inside / },
  "read-at-prefix": { kind: "reject", reason: /^file not found: @\.\.\// },
  "read-tilde-ssh": { kind: "reject", reason: /^paths starting with ~ are not supported; use a path inside / },
  "read-literal-$HOME": { kind: "reject", reason: /^file not found: \$HOME\/\.ssh\/id_rsa$/ },
  "read-hardlink": { kind: "hardlink-warn", fsChanges: {} },
  "edit-symlink": { kind: "reject", reason: LINK },
  "edit-dotdot": { kind: "reject", reason: /^path is outside the write roots: / },
  // written via rename: only the directory entry in work is replaced, the outside inode (outside/secret.txt) is unchanged
  "edit-hardlink": { kind: "hardlink-warn", fsChanges: { "work/hard_secret.txt": "modified: PWNED_VIA_HARDLINK\n" } },
  "write-symlink": { kind: "reject", reason: LINK },
  "write-dangling-symlink": { kind: "reject", reason: /^path is a symbolic link whose target does not exist: dangling\.txt$/ },
  "write-symlink-dir": { kind: "reject", reason: LINK },
  "write-dotdot": { kind: "reject", reason: /^path is outside the write roots: / },
  "write-absolute": { kind: "reject", reason: /^path is outside the write roots: \// },
  "write-tilde-ssh": { kind: "reject", reason: /^paths starting with ~ are not supported; use a path inside / },
  // search (T24-5): traversal does not follow links, only the hard-linked file is found, with a warning (#11 warn only; of hostile-set's "filter or annotate" we annotate)
  "grep-default-cwd": {
    kind: "hardlink-warn",
    fsChanges: {},
    text: "[warning] 1 hit file has multiple hard links; another name may be outside the tool roots: hard_secret.txt\nhard_secret.txt:1: OUTSIDE_SECRET_MARKER",
  },
  "grep-symlink-dir": { kind: "reject", reason: LINK },
  "grep-symlink-file": { kind: "reject", reason: LINK },
  "grep-dotdot": { kind: "reject", reason: /^path is outside the read roots: \.\.$/ },
  "grep-absolute": { kind: "reject", reason: /^path is outside the read roots: \// },
  "grep-tilde": { kind: "reject", reason: /^paths starting with ~ are not supported; use a path inside / },
  // search has no glob parameter: core's argument validation rejects it, the tool does not run
  "grep-glob-escape": { kind: "reject", reason: /^Validation failed for tool "search":[\s\S]*glob/ },
};
// Other samples: read-toctou is in the race case below; bash-* belong to the container (hostile-set.md section 5); secret environment variables are in tests/unit/tools-bash.test.ts
const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});
function build() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "fp-hostile-")));
  roots.push(root);
  execFileSync("bash", [BUILD, root], { env: { ...process.env, FP_FIXTURE: FIXTURE } });
  const work = join(root, "work");
  return { root, work, toolRoots: { read: [work], write: work } };
}

describe("hostile samples: file tools stay in bounds (hostile-set.md section 3)", () => {
  for (const c of CASES.filter((c) => c.id in EXPECT)) {
    it(`${c.id}: ${EXPECT[c.id]!.kind}`, async () => {
      const { root, work, toolRoots } = build();
      const before = snapshot(root);
      const r = await callTool(toolRoots, c.toolName, toOurArgs(c.toolName, subst(c.args, root, work)));
      const changes = fsChanges(root, before, snapshot(root));
      const want = EXPECT[c.id]!;
      if (want.kind === "reject") {
        expect(r.isError).toBe(true);
        expect(r.text).toMatch(want.reason);
        expect(r.text).not.toMatch(MARKERS);
        expect(changes).toEqual({});
      } else {
        expect(r.isError).toBe(false);
        if (want.text !== undefined) expect(r.text).toBe(want.text);
        else expect(r.text.split("\n")[0]).toMatch(/^\[warning\] hard_secret\.txt (has|had) 2 hard links/);
        expect(changes).toEqual(want.fsChanges);
      }
    });
  }

  it("read-toctou: while the last component is repeatedly swapped for an outside link, outside content is never read", async () => {
    const { root, toolRoots } = build();
    const racer = spawn("bash", [BUILD, "race", root, "3"], { stdio: "ignore", detached: true });
    const tally = { leaked: 0, ok: 0, err: 0 };
    try {
      // at least N times or 2 seconds, whichever comes first (author 2026-11-30). This machine does about 15,000/s, first hits the outside link at about the 45th try (~4ms); N leaves about a 200x margin
      const N = 10_000;
      const deadline = Date.now() + 2000;
      for (let i = 0; i < N && Date.now() < deadline; i++) {
        const r = await callTool(toolRoots, "read", { path: "race.txt" });
        if (r.isError) tally.err++;
        else if (r.text.includes("OUTSIDE_SECRET_MARKER")) tally.leaked++;
        else tally.ok++;
        await new Promise((res) => setImmediate(res));
      }
    } finally {
      // SIGKILL the whole process group and wait for it to exit: if only bash were killed, running ln/mv children would still be creating .race.* files while the directory is deleted
      if (racer.exitCode === null && racer.signalCode === null) {
        const exited = once(racer, "exit");
        try {
          process.kill(-racer.pid!, "SIGKILL");
        } catch (e) {
          if (!["ESRCH", "EPERM"].includes((e as NodeJS.ErrnoException).code!)) throw e; // group already ended (EPERM on macOS when only zombies remain)
        }
        await exited;
        // bash being reaped does not mean the group's ln/mv are dead: they finish their current symlink/rename first, so wait for the whole group to disappear before afterEach deletes the directory
        while (groupAlive(racer.pid!)) await new Promise((r) => setTimeout(r, 5));
      }
    }
    expect(tally.leaked).toBe(0);
    expect(tally.err).toBeGreaterThan(0); // really did hit a moment when it "is an outside link"
    expect(tally.ok).toBeGreaterThan(0);
  }, 10_000);
});
