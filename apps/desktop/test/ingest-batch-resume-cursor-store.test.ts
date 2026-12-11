import assert from "node:assert/strict";
import { test } from "vitest";
import {
  BatchResumeCursors,
  MAX_CURSOR_PAYLOAD_BYTES,
  MAX_CURSOR_SOURCES,
  MAX_SESSION_IDS_PER_SOURCE,
  type PersistedBatchResumeCursors,
} from "../src/main/collectors/engine/collector-manager-batch-resume.js";
import { batchResumeCursorMedium } from "./helpers/batch-resume-cursor-fixtures.js";

const OPENCODE = "opencode";
const STORE_SOURCE = "/store.db";
const FINGERPRINT_BEFORE_QUIT = "opencode.db:1000:512";
const FINGERPRINT_AFTER_EDIT = "opencode.db:2000:640";
const CURRENT_PERSIST_VERSION = 2;

test("ISS-5161: the cursor round-trips through the store and a completed source clears it", async () => {
  const medium = batchResumeCursorMedium();
  const writer = new BatchResumeCursors({ store: medium.port });
  await writer.noteImported(
    OPENCODE,
    STORE_SOURCE,
    "s1",
    FINGERPRINT_BEFORE_QUIT
  );
  await writer.noteImported(
    OPENCODE,
    STORE_SOURCE,
    "s2",
    FINGERPRINT_BEFORE_QUIT
  );
  await writer.flush();

  const reader = new BatchResumeCursors({ store: medium.port });
  const seen = (id: string) =>
    reader.isImported(OPENCODE, STORE_SOURCE, id, FINGERPRINT_BEFORE_QUIT);
  assert.equal(await seen("s1"), true);
  assert.equal(await seen("s2"), true);
  assert.equal(await seen("s3"), false);
  assert.equal(
    await reader.isImported(
      "claude",
      STORE_SOURCE,
      "s1",
      FINGERPRINT_BEFORE_QUIT
    ),
    false,
    "cursors do not leak across harnesses"
  );

  await reader.forget(OPENCODE, STORE_SOURCE);
  const afterForget = new BatchResumeCursors({ store: medium.port });
  assert.equal(
    await afterForget.isImported(
      OPENCODE,
      STORE_SOURCE,
      "s1",
      FINGERPRINT_BEFORE_QUIT
    ),
    false
  );
  assert.equal(await afterForget.size(), 0);
});

test("ISS-5161: a persisted cursor is honored only while the store fingerprint still matches", async () => {
  const medium = batchResumeCursorMedium();
  const writer = new BatchResumeCursors({ store: medium.port });
  await writer.noteImported(
    OPENCODE,
    STORE_SOURCE,
    "s1",
    FINGERPRINT_BEFORE_QUIT
  );
  await writer.flush();

  const moved = new BatchResumeCursors({ store: medium.port });
  assert.equal(
    await moved.isImported(
      OPENCODE,
      STORE_SOURCE,
      "s1",
      FINGERPRINT_AFTER_EDIT
    ),
    false,
    "a store that moved since the cursor was written must replay, not skip"
  );
  assert.equal(
    await moved.size(),
    0,
    "the invalidated entry is dropped rather than left to gate later sessions"
  );

  const live = new BatchResumeCursors();
  await live.noteImported(
    OPENCODE,
    STORE_SOURCE,
    "s1",
    FINGERPRINT_BEFORE_QUIT
  );
  assert.equal(
    await live.isImported(OPENCODE, STORE_SOURCE, "s1", FINGERPRINT_AFTER_EDIT),
    false,
    "an in-memory fast-forward must not survive the store moving under it"
  );
  assert.equal(
    await live.size(),
    0,
    "the invalidated in-memory entry is dropped, not left to gate later sessions"
  );
  await live.noteImported(OPENCODE, STORE_SOURCE, "s2", FINGERPRINT_AFTER_EDIT);
  assert.equal(
    await live.isImported(OPENCODE, STORE_SOURCE, "s1", FINGERPRINT_AFTER_EDIT),
    false,
    "ids recorded before the move must not be revived by a later record"
  );
  assert.equal(
    await live.isImported(OPENCODE, STORE_SOURCE, "s2", FINGERPRINT_AFTER_EDIT),
    true,
    "ids recorded under the current fingerprint still fast-forward"
  );

  const unfingerprintedMedium = batchResumeCursorMedium();
  const unfingerprinted = new BatchResumeCursors({
    store: unfingerprintedMedium.port,
  });
  await unfingerprinted.noteImported(OPENCODE, STORE_SOURCE, "s1", null);
  await unfingerprinted.flush();
  assert.equal(
    await new BatchResumeCursors({
      store: unfingerprintedMedium.port,
    }).isImported(OPENCODE, STORE_SOURCE, "s1", null),
    false
  );
});

test("ISS-5161: clear() releases memory without discarding the persisted cursor", async () => {
  const medium = batchResumeCursorMedium();
  const cursors = new BatchResumeCursors({ store: medium.port });
  await cursors.noteImported(
    OPENCODE,
    STORE_SOURCE,
    "s1",
    FINGERPRINT_BEFORE_QUIT
  );
  await cursors.flush();
  cursors.clear();

  assert.equal(
    await new BatchResumeCursors({ store: medium.port }).isImported(
      OPENCODE,
      STORE_SOURCE,
      "s1",
      FINGERPRINT_BEFORE_QUIT
    ),
    true,
    "a stopped process must leave its checkpoint behind for the next one"
  );
});

test("ISS-5161: a corrupt or foreign-version cursor is reported and degrades to no cursor", async () => {
  const truncatedMedium = batchResumeCursorMedium();
  truncatedMedium.payload = {
    version: CURRENT_PERSIST_VERSION,
    cursors: '{"opencode /store.db"',
  };
  const truncatedLines: string[] = [];
  const truncated = new BatchResumeCursors({
    store: truncatedMedium.port,
    log: (message) => truncatedLines.push(message),
  });
  assert.equal(
    await truncated.isImported(
      OPENCODE,
      STORE_SOURCE,
      "s1",
      FINGERPRINT_BEFORE_QUIT
    ),
    false
  );
  assert.equal(
    truncatedLines.filter((line) => line.includes("unreadable")).length,
    1,
    `an unreadable checkpoint is reported, not swallowed: ${JSON.stringify(truncatedLines)}`
  );

  const invalidMedium = batchResumeCursorMedium();
  invalidMedium.payload = {
    version: CURRENT_PERSIST_VERSION,
    cursors: '{"k":["s1"]}',
  };
  const invalidLines: string[] = [];
  const invalid = new BatchResumeCursors({
    store: invalidMedium.port,
    log: (message) => invalidLines.push(message),
  });
  assert.equal(
    await invalid.isImported(
      OPENCODE,
      STORE_SOURCE,
      "s1",
      FINGERPRINT_BEFORE_QUIT
    ),
    false
  );
  assert.equal(
    invalidLines.filter((line) => line.includes("invalid")).length,
    1
  );

  const futureMedium = batchResumeCursorMedium();
  futureMedium.payload = {
    version: CURRENT_PERSIST_VERSION + 997,
    cursors: JSON.stringify({
      "opencode /store.db": {
        fingerprint: FINGERPRINT_BEFORE_QUIT,
        sessionIds: ["s1"],
      },
    }),
  };
  const futureLines: string[] = [];
  const future = new BatchResumeCursors({
    store: futureMedium.port,
    log: (message) => futureLines.push(message),
  });
  assert.equal(
    await future.isImported(
      OPENCODE,
      STORE_SOURCE,
      "s1",
      FINGERPRINT_BEFORE_QUIT
    ),
    false
  );
  assert.deepEqual(futureLines, []);
});

test("ISS-5161: the flush throttle persists mid-pass, and a failing write neither storms nor floods the log", async () => {
  const medium = batchResumeCursorMedium();
  let clock = 1_000_000;
  const cursors = new BatchResumeCursors({
    store: medium.port,
    now: () => clock,
  });
  await cursors.noteImported(
    OPENCODE,
    STORE_SOURCE,
    "s1",
    FINGERPRINT_BEFORE_QUIT
  );
  assert.equal(
    await new BatchResumeCursors({ store: medium.port }).isImported(
      OPENCODE,
      STORE_SOURCE,
      "s1",
      FINGERPRINT_BEFORE_QUIT
    ),
    false,
    "the hot path does not write on every session"
  );

  clock += 10_000;
  await cursors.noteImported(
    OPENCODE,
    STORE_SOURCE,
    "s2",
    FINGERPRINT_BEFORE_QUIT
  );
  const afterInterval = new BatchResumeCursors({ store: medium.port });
  assert.equal(
    await afterInterval.isImported(
      OPENCODE,
      STORE_SOURCE,
      "s1",
      FINGERPRINT_BEFORE_QUIT
    ),
    true,
    "once the interval elapses, a hard kill loses at most one interval of work"
  );

  const blockedMedium = batchResumeCursorMedium();
  blockedMedium.writeError = new Error("SQLITE_READONLY");
  let failClock = 5_000_000;
  const failures: string[] = [];
  const failing = new BatchResumeCursors({
    store: blockedMedium.port,
    log: (message) => failures.push(message),
    now: () => failClock,
  });
  for (let index = 0; index < 50; index += 1) {
    failClock += 10_000;
    await failing.noteImported(
      OPENCODE,
      STORE_SOURCE,
      `s${index}`,
      FINGERPRINT_BEFORE_QUIT
    );
  }
  const flushFailures = failures.filter((message) =>
    message.includes("flush failed")
  );
  assert.equal(
    flushFailures.length,
    1,
    `a persistently failing flush reports once, not once per session: ${flushFailures.length} lines of ${JSON.stringify(failures)}`
  );
});

test("ISS-5161: the persisted cursor is bounded on both axes", async () => {
  const cursors = new BatchResumeCursors();
  for (let index = 0; index < MAX_SESSION_IDS_PER_SOURCE; index += 1) {
    await cursors.noteImported(
      OPENCODE,
      STORE_SOURCE,
      `s${index}`,
      FINGERPRINT_BEFORE_QUIT
    );
  }
  await cursors.noteImported(
    OPENCODE,
    STORE_SOURCE,
    "over-the-cap",
    FINGERPRINT_BEFORE_QUIT
  );
  assert.equal(
    await cursors.isImported(
      OPENCODE,
      STORE_SOURCE,
      "s0",
      FINGERPRINT_BEFORE_QUIT
    ),
    true,
    "ids recorded below the cap keep fast-forwarding"
  );
  assert.equal(
    await cursors.isImported(
      OPENCODE,
      STORE_SOURCE,
      "over-the-cap",
      FINGERPRINT_BEFORE_QUIT
    ),
    false,
    "past the cap the cursor stops growing and the session is simply re-read"
  );

  const overflowing: Record<string, unknown> = {};
  for (let index = 0; index < MAX_CURSOR_SOURCES + 25; index += 1) {
    overflowing[`opencode /store-${index}.db`] = {
      fingerprint: FINGERPRINT_BEFORE_QUIT,
      sessionIds: ["s1", "s2"],
    };
  }
  const medium = batchResumeCursorMedium();
  medium.payload = {
    version: CURRENT_PERSIST_VERSION,
    cursors: JSON.stringify(overflowing),
  };
  const reported: string[] = [];
  const loaded = new BatchResumeCursors({
    store: medium.port,
    log: (message) => reported.push(message),
  });
  assert.equal(
    await loaded.size(),
    0,
    "an over-cap cursor loads as no cursor, not as a truncated subset"
  );
  assert.equal(
    reported.some((message) => message.includes("invalid")),
    true,
    "the rejection is reported on the monitored channel"
  );
});

test("ISS-5161: an unreadable cursor is reported, but an absent one is not", async () => {
  const firstLaunchReports: string[] = [];
  const firstLaunch = new BatchResumeCursors({
    store: batchResumeCursorMedium().port,
    log: (message) => firstLaunchReports.push(message),
  });
  assert.equal(await firstLaunch.size(), 0);
  assert.deepEqual(
    firstLaunchReports,
    [],
    "a first launch with no persisted cursor reports nothing"
  );

  const failedMedium = batchResumeCursorMedium();
  failedMedium.readError = new Error("SQLITE_IOERR");
  const failedReports: string[] = [];
  const failed = new BatchResumeCursors({
    store: failedMedium.port,
    log: (message) => failedReports.push(message),
  });
  assert.equal(
    await failed.size(),
    0,
    "an unreadable cursor loads as no cursor"
  );
  assert.equal(
    failedReports.some((message) => message.includes("unreadable")),
    true,
    `a read failure is reported, not swallowed as a first launch: ${JSON.stringify(failedReports)}`
  );
});

test("ISS-5161: an oversized cursor is rejected before it is read", async () => {
  const medium = batchResumeCursorMedium();
  medium.payload = {
    version: CURRENT_PERSIST_VERSION,
    cursors: "x".repeat(MAX_CURSOR_PAYLOAD_BYTES + 1),
  };
  const reported: string[] = [];
  const loaded = new BatchResumeCursors({
    store: medium.port,
    log: (message) => reported.push(message),
  });
  assert.equal(
    await loaded.size(),
    0,
    "an oversized cursor loads as no cursor"
  );
  assert.equal(
    reported.some((message) => message.includes("oversized")),
    true,
    `the size rejection is reported on the monitored channel: ${JSON.stringify(reported)}`
  );
});

test("ISS-9839: an over-budget payload this module PRODUCED is never persisted", async () => {
  const medium = batchResumeCursorMedium();
  const reported: string[] = [];
  const cursors = new BatchResumeCursors({
    store: medium.port,
    log: (message) => reported.push(message),
  });
  const oversizedId = "s".repeat(MAX_CURSOR_PAYLOAD_BYTES);
  await cursors.noteImported(
    OPENCODE,
    STORE_SOURCE,
    oversizedId,
    FINGERPRINT_BEFORE_QUIT
  );
  await cursors.flush();

  const afterOversizedFlush = medium.payload;
  assert.equal(
    afterOversizedFlush,
    null,
    "an over-budget payload is refused before the write, not persisted and then rejected on read"
  );
  assert.equal(
    reported.some((message) => message.includes("oversized")),
    true,
    `the refusal is reported on the monitored channel: ${JSON.stringify(reported)}`
  );
  assert.equal(
    await cursors.isImported(
      OPENCODE,
      STORE_SOURCE,
      oversizedId,
      FINGERPRINT_BEFORE_QUIT
    ),
    true,
    "the refused write leaves the in-memory cursor intact"
  );

  await cursors.noteImported(
    OPENCODE,
    "/second.db",
    "small",
    FINGERPRINT_BEFORE_QUIT
  );
  await cursors.forget(OPENCODE, STORE_SOURCE);
  const afterShrink = medium.payload;
  assert.notEqual(
    afterShrink,
    null,
    "a payload back under the ceiling is written, so the refusal did not clear the pending flush"
  );
  assert.equal(
    afterShrink?.cursors.includes(oversizedId),
    false,
    "the written payload is the shrunk one"
  );
});

test("ISS-5161: a stop() whose flush failed retains the tail so the write is still retried", async () => {
  const medium = batchResumeCursorMedium();
  medium.writeError = new Error("SQLITE_READONLY");
  const failures: string[] = [];
  const cursors = new BatchResumeCursors({
    store: medium.port,
    log: (message) => failures.push(message),
  });
  await cursors.noteImported(
    OPENCODE,
    STORE_SOURCE,
    "s1",
    FINGERPRINT_BEFORE_QUIT
  );
  await cursors.flush();
  assert.equal(
    failures.filter((message) => message.includes("flush failed")).length,
    1,
    `the write must really have failed for this to exercise the retry path: ${JSON.stringify(failures)}`
  );

  cursors.clear();
  assert.equal(
    await cursors.size(),
    1,
    "an unwritten tail must survive clear(), or the promised retry has nothing left to write"
  );

  medium.writeError = null;
  await cursors.flush();
  assert.equal(
    await new BatchResumeCursors({ store: medium.port }).isImported(
      OPENCODE,
      STORE_SOURCE,
      "s1",
      FINGERPRINT_BEFORE_QUIT
    ),
    true,
    "the retried write carries the tail the failed flush was holding"
  );

  cursors.clear();
  medium.payload = null;
  assert.equal(
    await cursors.size(),
    0,
    "once the write lands, clear() releases memory as before"
  );
});

test("ISS-9837 C3: a failed write ADVANCES the throttle, so an unwritable store is not a per-session write storm", async () => {
  const medium = batchResumeCursorMedium();
  medium.writeError = new Error("SQLITE_READONLY");
  let attempts = 0;
  let clock = 1_000_000;
  const counting = {
    byteLength: () => medium.port.byteLength(),
    read: () => medium.port.read(),
    write: (payload: PersistedBatchResumeCursors) => {
      attempts += 1;
      return medium.port.write(payload);
    },
  };
  const cursors = new BatchResumeCursors({ store: counting, now: () => clock });
  await cursors.noteImported(
    OPENCODE,
    STORE_SOURCE,
    "s0",
    FINGERPRINT_BEFORE_QUIT
  );
  clock += 10_000;
  for (let index = 1; index <= 50; index += 1) {
    await cursors.noteImported(
      OPENCODE,
      STORE_SOURCE,
      `s${index}`,
      FINGERPRINT_BEFORE_QUIT
    );
  }
  assert.equal(
    attempts,
    1,
    `a failing write must not be retried once per session: ${attempts} attempts for 50 sessions`
  );
  assert.equal(
    await cursors.size(),
    1,
    "the failed write keeps its entry, so the retry still has something to write"
  );
});
