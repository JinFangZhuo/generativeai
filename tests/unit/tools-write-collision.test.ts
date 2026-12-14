import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWriteTool } from "../../packages/engine-runner/src/tools/write.js";

// Temporary file name collision (tools.md 1.3 commit to disk): make randomBytes return all zeros, so the temporary name is the .fp-00000000 already in the directory
const { randomBytes, passthrough } = vi.hoisted(() => ({ randomBytes: vi.fn(), passthrough: { fn: undefined as unknown } }));
vi.mock("node:crypto", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:crypto")>();
  passthrough.fn = real.randomBytes;
  randomBytes.mockImplementation(real.randomBytes as never);
  return { ...real, randomBytes };
});

let work: string;
beforeEach(() => {
  work = realpathSync(mkdtempSync(join(tmpdir(), "fp-collide-")));
  writeFileSync(join(work, ".fp-00000000"), "someone else's temp file");
  writeFileSync(join(work, "t.py"), "old\n");
});
afterEach(() => {
  rmSync(work, { recursive: true, force: true });
  randomBytes.mockReset();
  randomBytes.mockImplementation(passthrough.fn as never);
});
const write = (content: string) => createWriteTool({ read: [work], write: work }).execute("c", { path: "t.py", content });

describe("write: retries with another name on temporary file name collision and deletes only files it created", () => {
  it("succeeds with another name after one collision; someone else's .fp file is kept as is, and no temporary file is left", async () => {
    randomBytes.mockReturnValueOnce(Buffer.alloc(4));
    await write("new\n");
    expect(readFileSync(join(work, "t.py"), "utf8")).toBe("new\n");
    expect(readFileSync(join(work, ".fp-00000000"), "utf8")).toBe("someone else's temp file");
    expect(readdirSync(work).sort()).toEqual([".fp-00000000", "t.py"]);
    expect(randomBytes).toHaveBeenCalledTimes(2);
  });

  it("keeps colliding: fails after 5 retries, and both the target and someone else's .fp file are unchanged", async () => {
    randomBytes.mockReturnValue(Buffer.alloc(4));
    await expect(write("new\n")).rejects.toThrow("cannot write t.py: EEXIST");
    expect(randomBytes).toHaveBeenCalledTimes(5);
    expect(readFileSync(join(work, "t.py"), "utf8")).toBe("old\n");
    expect(readFileSync(join(work, ".fp-00000000"), "utf8")).toBe("someone else's temp file");
    expect(readdirSync(work).sort()).toEqual([".fp-00000000", "t.py"]);
  });
});
