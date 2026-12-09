import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vitest";
import { CollectorManager } from "../src/main/collectors/engine/collector-manager.js";
import {
  BatchResumeCursors,
  MAX_SESSION_IDS_PER_SOURCE,
} from "../src/main/collectors/engine/collector-manager-batch-resume.js";
import {
  createLiveYieldGate,
  MAX_MS_PER_LIVE_YIELD_QUANTUM,
  MIN_SESSIONS_PER_LIVE_YIELD_QUANTUM,
  MIN_SOURCES_PER_LIVE_YIELD_QUANTUM,
} from "../src/main/collectors/engine/collector-manager-low-duty-pacing.js";
import type { HarnessCollector } from "../src/main/collectors/types.js";
import { InvalidTokenCountError } from "../src/main/cost/token-counts.js";
import { deferred } from "./deferred.js";
import { batchResumeCursorMedium } from "./helpers/batch-resume-cursor-fixtures.js";
import {
  fakeFsWatcher,
  noopCooperativeDelay,
} from "./helpers/collector-manager-fixtures.js";
import { fakeCollector, makeSession } from "./normalized-session-test-utils.js";

const SOURCE_COUNT = 12;
const ADVERSARY_RESUMES = 6;
const MAX_EXPECTED_ENTRIES = 3;
const TEST_CASE_TIMEOUT_MS = 15_000;

test("ISS-5028: a never-draining live-event queue cannot starve the first backfill pass", {
  timeout: TEST_CASE_TIMEOUT_MS,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "iss-5028-live-yield-starvation-"));
  const liveFile = "live-activity.jsonl";
  writeFileSync(join(dir, liveFile), "{}\n");

  const sources: string[] = [];
  for (let index = 0; index < SOURCE_COUNT; index += 1) {
    const source = join(dir, `history-${index}.jsonl`);
    writeFileSync(source, "{}\n");
    sources.push(source);
  }

  const lines: string[] = [];
  const bootComplete = deferred();
  let listSourcesCalls = 0;
  let grown = 0;
  let emitWatcherEvent: ((filename: string) => void) | null = null;
  const adversaryArmed = () => listSourcesCalls <= ADVERSARY_RESUMES;

  try {
    const base = fakeCollector("claude", {
      sources,
      watchRoots: [dir],
      sessionIdForSource: (source) => `session-${source}`,
      parse: (source) =>
        Promise.resolve([makeSession({ sessionId: `session-${source}` })]),
    });
    const collector: HarnessCollector = {
      ...base,
      listSources: () => {
        listSourcesCalls += 1;
        if (listSourcesCalls > 1 && adversaryArmed()) {
          const source = join(dir, `grown-${grown++}.jsonl`);
          writeFileSync(source, "{}\n");
          sources.push(source);
        }
        return [...sources];
      },
    };

    const manager = new CollectorManager({
      importer: {
        importSession: () => {
          if (adversaryArmed()) {
            emitWatcherEvent?.(liveFile);
          }
          return { skipped: false, reactivated: false };
        },
      },
      stateDir: dir,
      emit: () => {},
      getCollectionMode: () => "watcher",
      cooperativeDelay: noopCooperativeDelay,
      catchupPollMs: null,
      log: (message) => lines.push(message),
      onBootImportComplete: () => bootComplete.resolve(),
      watchDirectory: (_root, listener) => {
        emitWatcherEvent = (filename) => listener("change", filename);
        return fakeFsWatcher();
      },
      collectors: [collector],
    });

    manager.start();
    await bootComplete.promise;
    await manager.stop();

    assert.ok(
      listSourcesCalls <= MAX_EXPECTED_ENTRIES,
      `the pass must converge within ${MAX_EXPECTED_ENTRIES} resumes, took ${listSourcesCalls}: ${JSON.stringify(lines)}`
    );
    assert.ok(
      lines.some((line) =>
        line.includes("session backfill [claude] first pass complete")
      ),
      `the first pass must complete: ${JSON.stringify(lines)}`
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ISS-5028: the yield gate holds a low-duty pass until its quantum is met", () => {
  const gate = createLiveYieldGate(true, () => true, 3);

  assert.equal(gate.shouldYield(), false, "no source completed yet");
  gate.noteSourceCompleted();
  gate.noteSourceCompleted();
  assert.equal(gate.shouldYield(), false, "still under the floor");
  gate.noteSourceCompleted();
  assert.equal(gate.shouldYield(), true, "the quantum is met");
  assert.equal(gate.sourcesThisQuantum(), 3);
});

test("ISS-5028: a live-watcher import never yields, and an absent predicate never yields", () => {
  const liveImport = createLiveYieldGate(false, () => true, 1);
  liveImport.noteSourceCompleted();
  assert.equal(liveImport.shouldYield(), false);

  const noPredicate = createLiveYieldGate(true, undefined, 1);
  noPredicate.noteSourceCompleted();
  assert.equal(noPredicate.shouldYield(), false);
});

test("ISS-5028: the quantum is also met by elapsed time, so a slow or batch source still yields", () => {
  let nowMs = 1000;
  const gate = createLiveYieldGate(
    true,
    () => true,
    MIN_SOURCES_PER_LIVE_YIELD_QUANTUM,
    MAX_MS_PER_LIVE_YIELD_QUANTUM,
    () => nowMs
  );

  assert.equal(gate.shouldYield(), false, "no work done yet");
  nowMs += MAX_MS_PER_LIVE_YIELD_QUANTUM - 1;
  assert.equal(
    gate.shouldYield(),
    false,
    "still inside the time escape, and no source has completed"
  );

  nowMs += 1;
  assert.equal(
    gate.shouldYield(),
    true,
    "the time escape opens the gate with zero completed sources (the batch-harness shape)"
  );
  assert.equal(
    gate.sourcesThisQuantum(),
    0,
    "the escape fired on elapsed time, not on source count"
  );
});

test("ISS-5028: the time escape never overrides a quiet event queue", () => {
  let nowMs = 0;
  const gate = createLiveYieldGate(
    true,
    () => false,
    MIN_SOURCES_PER_LIVE_YIELD_QUANTUM,
    MAX_MS_PER_LIVE_YIELD_QUANTUM,
    () => nowMs
  );

  nowMs = MAX_MS_PER_LIVE_YIELD_QUANTUM * 10;
  assert.equal(
    gate.shouldYield(),
    false,
    "the quantum only permits a yield; the watcher predicate still decides"
  );
});

test("ISS-5028: a quiet event queue still never yields, whatever the quantum", () => {
  const gate = createLiveYieldGate(true, () => false);

  for (let index = 0; index < MIN_SOURCES_PER_LIVE_YIELD_QUANTUM + 1; index++) {
    gate.noteSourceCompleted();
  }

  assert.equal(gate.shouldYield(), false);
});

test("ISS-5028: the mid-source gate takes only the durable-session floor", () => {
  let nowMs = 1000;
  const gate = createLiveYieldGate(
    true,
    () => true,
    2,
    5000,
    () => nowMs,
    3
  );

  gate.noteSourceCompleted();
  gate.noteSourceCompleted();
  nowMs += 5000;
  assert.equal(
    gate.shouldYield(),
    true,
    "the checkpointed site is open on sources and elapsed work"
  );
  assert.equal(
    gate.shouldYieldMidSource(),
    false,
    "neither term reaches the site with no checkpoint"
  );

  gate.noteSessionImported();
  gate.noteSessionImported();
  assert.equal(
    gate.shouldYieldMidSource(),
    false,
    "still under the durable-session floor"
  );
  gate.noteSessionImported();
  assert.equal(gate.shouldYieldMidSource(), true, "the session quantum is met");
  assert.equal(gate.sessionsThisQuantum(), 3);
});

test("ISS-5028: a live-watcher import never yields mid-source either", () => {
  const liveImport = createLiveYieldGate(
    false,
    () => true,
    1,
    1000,
    Date.now,
    1
  );
  liveImport.noteSessionImported();
  assert.equal(liveImport.shouldYieldMidSource(), false);
});

test("ISS-5028: time parked at the user's backfill pause is not time spent working", () => {
  let nowMs = 0;
  const quantumMs = 1000;
  const gate = createLiveYieldGate(
    true,
    () => true,
    10,
    quantumMs,
    () => nowMs
  );

  gate.noteParked();
  nowMs += quantumMs * 10;
  assert.equal(
    gate.workingMsThisQuantum(),
    0,
    "a parked pass has done no work, however long it sat there"
  );
  assert.equal(
    gate.shouldYield(),
    false,
    "the time escape must not be open the instant the user resumes"
  );

  gate.noteUnparked();
  nowMs += quantumMs - 1;
  assert.equal(gate.workingMsThisQuantum(), quantumMs - 1);
  assert.equal(gate.shouldYield(), false, "still inside the quantum");
  nowMs += 1;
  assert.equal(gate.shouldYield(), true, "a full quantum of real work");
});

test("ISS-5028: an unmatched unpark cannot rewind the quantum clock", () => {
  let nowMs = 0;
  const gate = createLiveYieldGate(
    true,
    () => true,
    10,
    1000,
    () => nowMs
  );

  nowMs += 5000;
  gate.noteUnparked();
  assert.equal(
    gate.workingMsThisQuantum(),
    5000,
    "unparking without a park discounts nothing"
  );
  gate.noteParked();
  gate.noteParked();
  nowMs += 5000;
  gate.noteUnparked();
  assert.equal(
    gate.workingMsThisQuantum(),
    5000,
    "a re-entrant park still discounts the interval exactly once"
  );
});

test("ISS-5028: the batch resume cursor is scoped per source and dropped on completion", async () => {
  const cursors = new BatchResumeCursors();
  const fp = "opencode.db:1000:512";

  await cursors.noteImported("opencode", "/store.db", "s1", fp);
  assert.equal(
    await cursors.isImported("opencode", "/store.db", "s1", fp),
    true
  );
  assert.equal(
    await cursors.isImported("opencode", "/store.db", "s2", fp),
    false
  );
  assert.equal(
    await cursors.isImported("claude", "/store.db", "s1", fp),
    false,
    "cursors do not leak across harnesses"
  );
  assert.equal(
    await cursors.isImported("opencode", "/other.db", "s1", fp),
    false,
    "nor across sources of the same harness"
  );

  await cursors.noteImported("opencode", "/store.db", "s2", fp);
  assert.equal(
    await cursors.isImported("opencode", "/store.db", "s2", fp),
    true
  );

  await cursors.forget("opencode", "/store.db");
  assert.equal(
    await cursors.isImported("opencode", "/store.db", "s1", fp),
    false
  );
  assert.equal(
    await cursors.isImported("opencode", "/store.db", "s2", fp),
    false
  );

  await cursors.noteImported("opencode", "/store.db", "s3", fp);
  cursors.clear();
  assert.equal(
    await cursors.isImported("opencode", "/store.db", "s3", fp),
    false
  );
});

const BATCH_SESSION_COUNT = MIN_SESSIONS_PER_LIVE_YIELD_QUANTUM * 2 + 50;
const MAX_EXPECTED_BATCH_ENTRIES = 4;

test("ISS-5028: repeated mid-source yields walk forward through a batch store instead of replaying it", {
  timeout: TEST_CASE_TIMEOUT_MS,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "iss-5028-batch-resume-"));
  const store = join(dir, "opencode.db");
  writeFileSync(store, "{}\n");
  const liveFile = "live-activity.jsonl";
  writeFileSync(join(dir, liveFile), "{}\n");

  const lines: string[] = [];
  const bootComplete = deferred();
  let listSourcesCalls = 0;
  let emitWatcherEvent: ((filename: string) => void) | null = null;
  const adversaryArmed = () =>
    listSourcesCalls <= MAX_EXPECTED_BATCH_ENTRIES * 2;
  const importedIds: string[] = [];

  try {
    const base = fakeCollector("opencode", {
      batch: true,
      sources: [store],
      watchRoots: [dir],
      parse: (source) =>
        Promise.resolve(
          source === store
            ? Array.from({ length: BATCH_SESSION_COUNT }, (_unused, index) =>
                makeSession({ sessionId: `batch-${index}` })
              )
            : []
        ),
    });
    const collector: HarnessCollector = {
      ...base,
      listSources: () => {
        listSourcesCalls += 1;
        return [store];
      },
      markSourceImported: () => true,
    };

    const manager = new CollectorManager({
      importer: {
        importSession: (session) => {
          importedIds.push(session.sessionId);
          if (adversaryArmed()) {
            emitWatcherEvent?.(liveFile);
          }
          return { skipped: false, reactivated: false };
        },
      },
      stateDir: dir,
      emit: () => {},
      getCollectionMode: () => "watcher",
      cooperativeDelay: noopCooperativeDelay,
      catchupPollMs: null,
      log: (message) => lines.push(message),
      onBootImportComplete: () => bootComplete.resolve(),
      watchDirectory: (_root, listener) => {
        emitWatcherEvent = (filename) => listener("change", filename);
        return fakeFsWatcher();
      },
      collectors: [collector],
    });

    manager.start();
    await bootComplete.promise;
    await manager.stop();

    assert.ok(
      listSourcesCalls <= MAX_EXPECTED_BATCH_ENTRIES,
      `the batch store must converge within ${MAX_EXPECTED_BATCH_ENTRIES} entries, took ${listSourcesCalls}: ${JSON.stringify(lines)}`
    );
    const historical = importedIds.filter((id) => id.startsWith("batch-"));
    assert.equal(
      new Set(historical).size,
      BATCH_SESSION_COUNT,
      "every session in the store must be imported"
    );
    assert.equal(
      historical.length,
      BATCH_SESSION_COUNT,
      `no session may be re-imported by a resumed quantum: ${historical.length} writes for ${BATCH_SESSION_COUNT} sessions`
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ISS-5028: a backlog of failing sources still yields to queued live events", {
  timeout: TEST_CASE_TIMEOUT_MS,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "iss-5028-error-yield-"));
  const liveFile = "live-activity.jsonl";
  writeFileSync(join(dir, liveFile), "{}\n");
  const sources: string[] = [];
  for (
    let index = 0;
    index < MIN_SOURCES_PER_LIVE_YIELD_QUANTUM + 2;
    index += 1
  ) {
    const source = join(dir, `history-${index}.jsonl`);
    writeFileSync(source, "{}\n");
    sources.push(source);
  }

  const lines: string[] = [];
  const bootComplete = deferred();
  let listSourcesCalls = 0;
  let emitWatcherEvent: ((filename: string) => void) | null = null;
  const parsed: string[] = [];

  try {
    const base = fakeCollector("claude", {
      sources,
      watchRoots: [dir],
      parse: (source) => {
        if (!sources.includes(source)) {
          return Promise.resolve([]);
        }
        parsed.push(source);
        emitWatcherEvent?.(liveFile);
        return Promise.reject(new InvalidTokenCountError("inputTokens"));
      },
    });
    const collector: HarnessCollector = {
      ...base,
      listSources: () => {
        listSourcesCalls += 1;
        return [...sources];
      },
    };

    const manager = new CollectorManager({
      importer: {
        importSession: () => ({ skipped: false, reactivated: false }),
      },
      stateDir: dir,
      emit: () => {},
      getCollectionMode: () => "watcher",
      cooperativeDelay: noopCooperativeDelay,
      catchupPollMs: null,
      log: (message) => lines.push(message),
      onBootImportComplete: () => bootComplete.resolve(),
      watchDirectory: (_root, listener) => {
        emitWatcherEvent = (filename) => listener("change", filename);
        return fakeFsWatcher();
      },
      collectors: [collector],
    });

    manager.start();
    await bootComplete.promise;
    await manager.stop();

    assert.ok(
      listSourcesCalls >= 2,
      `the failing backlog must return early for the queued live events, not run to the end of the pass: entries=${listSourcesCalls} ${JSON.stringify(lines)}`
    );
    assert.deepEqual([...parsed].sort(), [...sources].sort());
    assert.ok(
      lines.some((line) =>
        line.includes("session backfill [claude] first pass complete")
      ),
      `the first pass must complete: ${JSON.stringify(lines)}`
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ISS-5161: a saturated resume cursor stops yielding mid-source instead of starving forever", {
  timeout: TEST_CASE_TIMEOUT_MS,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "iss-5161-cursor-saturation-"));
  const store = join(dir, "opencode.db");
  writeFileSync(store, "{}\n");
  const liveFile = "live-activity.jsonl";
  writeFileSync(join(dir, liveFile), "{}\n");
  const fingerprint = "opencode.db:1000:512";

  const medium = batchResumeCursorMedium();
  medium.payload = {
    version: 2,
    cursors: JSON.stringify({
      [`opencode ${store}`]: {
        fingerprint,
        sessionIds: Array.from(
          { length: MAX_SESSION_IDS_PER_SOURCE },
          (_unused, index) => `p${index}`
        ),
      },
    }),
  };

  const lines: string[] = [];
  const bootComplete = deferred();
  let listSourcesCalls = 0;
  let emitWatcherEvent: ((filename: string) => void) | null = null;
  const adversaryArmed = () =>
    listSourcesCalls <= MAX_EXPECTED_BATCH_ENTRIES * 2;
  const importedIds: string[] = [];

  try {
    const base = fakeCollector("opencode", {
      batch: true,
      sources: [store],
      watchRoots: [dir],
      parse: (source) =>
        Promise.resolve(
          source === store
            ? Array.from({ length: BATCH_SESSION_COUNT }, (_unused, index) =>
                makeSession({ sessionId: `batch-${index}` })
              )
            : []
        ),
    });
    const collector: HarnessCollector = {
      ...base,
      listSources: () => {
        listSourcesCalls += 1;
        return [store];
      },
      sourceFingerprint: () => fingerprint,
      markSourceImported: () => true,
    };

    const manager = new CollectorManager({
      importer: {
        importSession: (session) => {
          importedIds.push(session.sessionId);
          if (adversaryArmed()) {
            emitWatcherEvent?.(liveFile);
          }
          return { skipped: false, reactivated: false };
        },
      },
      stateDir: dir,
      batchResumeCursorStore: medium.port,
      emit: () => {},
      getCollectionMode: () => "watcher",
      cooperativeDelay: noopCooperativeDelay,
      catchupPollMs: null,
      log: (message) => lines.push(message),
      onBootImportComplete: () => bootComplete.resolve(),
      watchDirectory: (_root, listener) => {
        emitWatcherEvent = (filename) => listener("change", filename);
        return fakeFsWatcher();
      },
      collectors: [collector],
    });

    manager.start();
    await bootComplete.promise;
    await manager.stop();

    const historical = importedIds.filter((id) => id.startsWith("batch-"));
    assert.equal(
      historical.length,
      BATCH_SESSION_COUNT,
      `a saturated cursor must not replay the store on every resume: ${historical.length} writes for ${BATCH_SESSION_COUNT} sessions`
    );
    assert.equal(
      new Set(historical).size,
      BATCH_SESSION_COUNT,
      "every session in the store must still be imported"
    );
    assert.ok(
      listSourcesCalls <= MAX_EXPECTED_BATCH_ENTRIES,
      `the saturated source must converge within ${MAX_EXPECTED_BATCH_ENTRIES} entries, took ${listSourcesCalls}: ${JSON.stringify(lines)}`
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
