import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { OpencodeParentLinkReadStatus } from "../src/main/collectors/opencode/opencode-parser.js";
import {
  materializeOpencodeTranscripts,
  type OpencodeMaterializerDeps,
  opencodeMaterializerFingerprintPath,
} from "../src/main/transcript-sync/opencode-materializer.js";
import { makeSession } from "./normalized-session-test-utils.js";
import {
  dbStats,
  type FakeFs,
  fakeFs,
  HOME,
  linked,
  loaded,
  ROOT,
  STATE_DIR,
} from "./opencode-materializer-test-utils.js";

const FINGERPRINT_PATH = opencodeMaterializerFingerprintPath(STATE_DIR);
const ESCAPE_PATTERN =
  /^opencode materialize skipped \.\.\/escape: materialize target escapes root: /;

function run(
  fs: FakeFs,
  overrides: Partial<OpencodeMaterializerDeps> = {}
): string[] {
  const logs: string[] = [];
  materializeOpencodeTranscripts(STATE_DIR, {
    loadSessions: () =>
      loaded([
        makeSession({ sessionId: "opencode-abc", entrypoint: "opencode" }),
      ]),
    readParentLinks: () => linked([{ sessionId: "abc", parentId: null }]),
    openCodeHome: () => HOME,
    fsImpl: fs,
    log: (message) => logs.push(message),
    ...overrides,
  });
  return logs;
}

describe("load and linkage failures", () => {
  for (const [label, thrown, text] of [
    ["an Error", new Error("db locked"), "db locked"],
    ["a non-Error", "raw failure", "raw failure"],
  ] as const) {
    it(`logs ${label} load failure and writes nothing`, () => {
      const fs = fakeFs(dbStats(1000, 10));
      const logs = run(fs, {
        loadSessions: () => {
          throw thrown;
        },
      });
      assert.deepEqual(logs, [`opencode materialize load failed: ${text}`]);
      assert.equal(fs.files.size, 0);
    });

    it(`logs ${label} unreadable linkage and leaves the checkpoint unwritten`, () => {
      const fs = fakeFs(dbStats(1000, 10));
      const logs = run(fs, {
        readParentLinks: () => ({
          status: OpencodeParentLinkReadStatus.Unreadable,
          error: thrown,
        }),
      });
      assert.deepEqual(logs, [
        `opencode materialize skipped: parent linkage unreadable (${text}); leaving projections and fingerprint untouched`,
      ]);
      assert.equal(fs.files.size, 0);
    });
  }

  it("a legacy linkage read materializes every session flat", () => {
    const fs = fakeFs(dbStats(1000, 10));
    run(fs, {
      loadSessions: () =>
        loaded([
          makeSession({ sessionId: "opencode-abc", entrypoint: "opencode" }),
          makeSession({ sessionId: "opencode-kid", entrypoint: "opencode" }),
        ]),
      readParentLinks: () => ({ status: OpencodeParentLinkReadStatus.Legacy }),
    });
    assert.ok(fs.files.has(`${ROOT}/opencode-abc/main.jsonl`));
    assert.ok(fs.files.has(`${ROOT}/opencode-kid/main.jsonl`));
    assert.ok(fs.files.has(FINGERPRINT_PATH));
  });
});

describe("write failures withhold the checkpoint", () => {
  it("refuses a session id that escapes the materialized root", () => {
    const fs = fakeFs(dbStats(1000, 10));
    const logs = run(fs, {
      loadSessions: () =>
        loaded([
          makeSession({ sessionId: "../escape", entrypoint: "opencode" }),
        ]),
      readParentLinks: () => linked([]),
    });
    assert.equal(logs.filter((l) => ESCAPE_PATTERN.test(l)).length, 1);
    assert.equal(fs.files.size, 0);
  });

  it("logs a non-Error write throw and withholds the checkpoint", () => {
    const fs = fakeFs(dbStats(1000, 10));
    const rawFailure: unknown = "disk full";
    fs.writeFileSync = () => {
      throw rawFailure;
    };
    const logs = run(fs);
    assert.ok(
      logs.includes("opencode materialize skipped opencode-abc: disk full")
    );
    assert.equal(fs.files.has(FINGERPRINT_PATH), false);
  });
});

describe("prune and reap failures", () => {
  for (const [label, thrown, text] of [
    ["an Error", new Error("EBUSY"), "EBUSY"],
    ["a non-Error", "busy", "busy"],
  ] as const) {
    it(`logs ${label} prune failure and withholds the checkpoint`, () => {
      const fs = fakeFs(dbStats(1000, 10));
      fs.files.set(`${ROOT}/opencode-gone/main.jsonl`, "stale");
      fs.rmSync = () => {
        throw thrown;
      };
      const logs = run(fs);
      assert.ok(
        logs.includes(
          `opencode materialize prune failed opencode-gone/main.jsonl: ${text}`
        )
      );
      assert.ok(fs.files.has(`${ROOT}/opencode-abc/main.jsonl`));
      assert.equal(fs.files.has(FINGERPRINT_PATH), false);
    });

    it(`logs ${label} reap failure without withholding the checkpoint`, () => {
      const fs = fakeFs(dbStats(1000, 10));
      const temp = ".main.jsonl.1.2.tmp";
      fs.files.set(`${ROOT}/opencode-abc/${temp}`, "partial");
      fs.rmSync = () => {
        throw thrown;
      };
      const logs = run(fs);
      assert.ok(
        logs.includes(
          `opencode materialize could not reap abandoned temp ${temp}: ${text}`
        )
      );
      assert.ok(fs.files.has(FINGERPRINT_PATH));
    });
  }

  it("ignores loose files in the root and non-file entries in a session dir", () => {
    const fs = fakeFs(dbStats(1000, 10));
    fs.files.set(`${ROOT}/loose.jsonl`, "loose");
    fs.files.set(`${ROOT}/opencode-gone/nested/deep.jsonl`, "deep");
    const logs = run(fs);
    assert.ok(fs.files.has(`${ROOT}/loose.jsonl`));
    assert.ok(fs.files.has(`${ROOT}/opencode-gone/nested/deep.jsonl`));
    assert.ok(fs.files.has(FINGERPRINT_PATH));
    assert.deepEqual(logs, []);
  });
});
