import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, test } from "vitest";
import {
  abbreviateHomePath,
  checkPathReadable,
  checkPathReadableAsync,
  probeFileAccessBlocks,
} from "../src/main/collectors/engine/file-access-probe.js";
import type { PathReadability } from "../src/main/util/path-readability.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "file-access-probe-"));
  tempDirs.push(dir);
  return dir;
}

describe("checkPathReadable", () => {
  test("a readable directory is readable", () => {
    assert.equal(checkPathReadable(makeTempDir()), "readable");
  });

  test("a nonexistent path is absent, not blocked", () => {
    const missing = path.join(makeTempDir(), "does-not-exist");
    assert.equal(checkPathReadable(missing), "absent");
  });

  const cannotDenyRead = process.getuid === undefined || process.getuid() === 0;
  test("a permission-denied directory is blocked", {
    skip: cannotDenyRead,
  }, () => {
    const denied = makeTempDir();
    fs.chmodSync(denied, 0o000);
    try {
      assert.equal(checkPathReadable(denied), "blocked");
    } finally {
      fs.chmodSync(denied, 0o700);
    }
  });
});

describe("checkPathReadableAsync", () => {
  test("a readable directory is readable", async () => {
    assert.equal(await checkPathReadableAsync(makeTempDir()), "readable");
  });

  test("a nonexistent path is absent, not blocked", async () => {
    const missing = path.join(makeTempDir(), "does-not-exist");
    assert.equal(await checkPathReadableAsync(missing), "absent");
  });

  test("a regular file is unknown, not readable", async () => {
    const file = path.join(makeTempDir(), "transcript.jsonl");
    fs.writeFileSync(file, "{}");
    assert.equal(await checkPathReadableAsync(file), "unknown");
  });

  const cannotDenyReadAsync =
    process.getuid === undefined || process.getuid() === 0;
  test("a permission-denied directory is blocked", {
    skip: cannotDenyReadAsync,
  }, async () => {
    const denied = makeTempDir();
    fs.chmodSync(denied, 0o000);
    try {
      assert.equal(await checkPathReadableAsync(denied), "blocked");
    } finally {
      fs.chmodSync(denied, 0o700);
    }
  });
});

describe("abbreviateHomePath", () => {
  const home = os.homedir();

  test("a descendant of home is abbreviated", () => {
    assert.equal(
      abbreviateHomePath(path.join(home, "code", "orbit-api")),
      path.join("~", "code", "orbit-api")
    );
  });

  test("home itself is ~", () => {
    assert.equal(abbreviateHomePath(home), "~");
  });

  test("a sibling whose name merely starts with home's is not abbreviated", () => {
    const sibling = `${home}by${path.sep}code`;
    assert.equal(abbreviateHomePath(sibling), sibling);
  });

  test("a path outside home is returned unchanged", () => {
    assert.equal(abbreviateHomePath("/opt/orbit/ledger"), "/opt/orbit/ledger");
  });
});

describe("probeFileAccessBlocks", () => {
  const home = os.homedir();
  const codexRoot = path.join(home, ".codex", "sessions");
  const claudeRoot = path.join(home, ".claude", "projects");

  const fakeChecker =
    (verdicts: Record<string, PathReadability>) =>
    (root: string): PathReadability =>
      verdicts[root] ?? "readable";

  test("reports one home-abbreviated block per harness with an unreadable root", () => {
    const blocks = probeFileAccessBlocks(
      [{ harness: "codex", roots: [codexRoot] }],
      fakeChecker({ [codexRoot]: "blocked" })
    );
    assert.deepEqual(blocks, [{ harness: "codex", path: "~/.codex/sessions" }]);
  });

  test("readable and absent roots are not blocks", () => {
    const blocks = probeFileAccessBlocks(
      [
        { harness: "codex", roots: [codexRoot] },
        { harness: "claude", roots: [claudeRoot] },
      ],
      fakeChecker({ [codexRoot]: "readable", [claudeRoot]: "absent" })
    );
    assert.deepEqual(blocks, []);
  });

  test("a harness is reported once (its first blocked root), not per subdir", () => {
    const archived = path.join(home, ".codex", "archived_sessions");
    const blocks = probeFileAccessBlocks(
      [{ harness: "codex", roots: [codexRoot, archived] }],
      fakeChecker({ [codexRoot]: "blocked", [archived]: "blocked" })
    );
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0]?.path, "~/.codex/sessions");
  });

  test("only blocked harnesses are reported across a mixed set", () => {
    const blocks = probeFileAccessBlocks(
      [
        { harness: "claude", roots: [claudeRoot] },
        { harness: "codex", roots: [codexRoot] },
      ],
      fakeChecker({ [claudeRoot]: "readable", [codexRoot]: "blocked" })
    );
    assert.deepEqual(
      blocks.map((block) => block.harness),
      ["codex"]
    );
  });
});
