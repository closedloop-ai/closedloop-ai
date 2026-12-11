import assert from "node:assert/strict";
import { test } from "vitest";
import {
  materializeOpencodeTranscripts,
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

const PROJECTION_REVISION_PREFIX_RE = /^rev:\d+\|/;

const PROJECTION_FILE_RE = /\.jsonl$/;

test("ISS-5337: a reparented child is never on disk under BOTH roots, at any instant of the pass", () => {
  const fs = fakeFs(dbStats(1000, 10));
  const parents = ["alpha", "beta"].map((id) =>
    makeSession({ sessionId: `opencode-${id}`, entrypoint: "opencode" })
  );
  const child = makeSession({
    sessionId: "opencode-kid",
    entrypoint: "opencode",
  });
  const sessions = [...parents, child];

  materializeOpencodeTranscripts(STATE_DIR, {
    loadSessions: () => loaded(sessions),
    readParentLinks: () =>
      linked([
        { sessionId: "alpha", parentId: null },
        { sessionId: "beta", parentId: null },
        { sessionId: "kid", parentId: "alpha" },
      ]),
    openCodeHome: () => HOME,
    fsImpl: fs,
  });
  const oldPath = `${ROOT}/opencode-alpha/subagent:kid.jsonl`;
  const newPath = `${ROOT}/opencode-beta/subagent:kid.jsonl`;
  assert.ok(fs.files.has(oldPath), "sweep 1 filed the child under alpha");

  fs.stats.set(`${HOME}/opencode.db`, { mtimeMs: 2000, size: 11 });
  const snapshots = recordProjectionSnapshots(fs);
  materializeOpencodeTranscripts(STATE_DIR, {
    loadSessions: () => loaded(sessions),
    readParentLinks: () =>
      linked([
        { sessionId: "alpha", parentId: null },
        { sessionId: "beta", parentId: null },
        { sessionId: "kid", parentId: "beta" },
      ]),
    openCodeHome: () => HOME,
    fsImpl: fs,
  });

  assert.ok(fs.files.has(newPath), "sweep 2 filed the child under beta");
  assert.equal(fs.files.has(oldPath), false, "and dropped the alpha copy");
  const torn = snapshots.findIndex(
    (published) => published.has(oldPath) && published.has(newPath)
  );
  assert.equal(
    torn,
    -1,
    `the child was published under both roots at snapshot ${torn} — a pass cut there double-publishes it`
  );
});

test("ISS-5337: a checkpoint from the pre-re-root revision does not gate the re-file", () => {
  const fs = fakeFs(dbStats(1000, 10));
  const session = makeSession({
    sessionId: "opencode-abc",
    entrypoint: "opencode",
  });
  let loadCount = 0;
  const deps = {
    loadSessions: () => {
      loadCount += 1;
      return loaded([session]);
    },
    readParentLinks: () => linked([{ sessionId: "abc", parentId: null }]),
    openCodeHome: () => HOME,
    fsImpl: fs,
  };

  materializeOpencodeTranscripts(STATE_DIR, deps);
  assert.equal(loadCount, 1);
  const fingerprintPath = opencodeMaterializerFingerprintPath(STATE_DIR);
  const current = fs.files.get(fingerprintPath);
  assert.ok(current, "sweep 1 wrote a checkpoint");

  fs.files.set(
    fingerprintPath,
    current.replace(PROJECTION_REVISION_PREFIX_RE, "rev:1|")
  );

  materializeOpencodeTranscripts(STATE_DIR, deps);
  assert.equal(
    loadCount,
    2,
    "the pre-re-root checkpoint must not short-circuit the upgrade's one re-derive"
  );
  assert.equal(
    fs.files.get(fingerprintPath),
    current,
    "and the checkpoint is rewritten at the current projection revision"
  );
});

function recordProjectionSnapshots(fs: FakeFs): Set<string>[] {
  const snapshots: Set<string>[] = [];
  const capture = (): void => {
    snapshots.push(
      new Set(
        [...fs.files.keys()].filter(
          (filePath) =>
            filePath.startsWith(ROOT) && PROJECTION_FILE_RE.test(filePath)
        )
      )
    );
  };
  const { writeFileSync, renameSync, rmSync } = fs;
  fs.writeFileSync = (p, data) => {
    writeFileSync(p, data);
    capture();
  };
  fs.renameSync = (from, to) => {
    renameSync(from, to);
    capture();
  };
  fs.rmSync = (p, opts) => {
    rmSync(p, opts);
    capture();
  };
  return snapshots;
}
