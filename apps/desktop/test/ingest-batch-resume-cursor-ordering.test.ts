import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vitest";
import { CollectorManager } from "../src/main/collectors/engine/collector-manager.js";
import type {
  BatchResumeCursorStore,
  PersistedBatchResumeCursors,
} from "../src/main/collectors/engine/collector-manager-batch-resume.js";
import type { HarnessCollector } from "../src/main/collectors/types.js";
import { deferred } from "./deferred.js";
import { batchResumeCursorMedium } from "./helpers/batch-resume-cursor-fixtures.js";
import {
  fakeFsWatcher,
  noopCooperativeDelay,
} from "./helpers/collector-manager-fixtures.js";
import { fakeCollector, makeSession } from "./normalized-session-test-utils.js";

const OPENCODE = "opencode";
const FINGERPRINT = "opencode.db:1000:512";
const BATCH_SESSION_COUNT = 40;
const IMPORTS_BEFORE_QUIT = 15;
const INCOMPLETE_SESSION_IDS = new Set(["batch-2", "batch-7", "batch-11"]);
const FAILED_SESSION_ID = "batch-5";
const TEST_CASE_TIMEOUT_MS = 15_000;

type WriteLog = {
  store: BatchResumeCursorStore;
  payloads: PersistedBatchResumeCursors[];
};

function recordingCursorStore(): WriteLog {
  const medium = batchResumeCursorMedium();
  const payloads: PersistedBatchResumeCursors[] = [];
  return {
    payloads,
    store: {
      byteLength: () => medium.port.byteLength(),
      read: () => medium.port.read(),
      write: async (payload) => {
        payloads.push(payload);
        await medium.port.write(payload);
      },
    },
  };
}

function checkpointedIds(payloads: PersistedBatchResumeCursors[]): string[] {
  const ids: string[] = [];
  for (const payload of payloads) {
    const cursors = JSON.parse(payload.cursors) as Record<
      string,
      { sessionIds: string[] }
    >;
    for (const entry of Object.values(cursors)) {
      ids.push(...entry.sessionIds);
    }
  }
  return ids;
}

test("ISS-9839 (ISS-9837 C1): no state the cursor is ever written in names a session the sink had not committed", {
  timeout: TEST_CASE_TIMEOUT_MS,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "iss-9839-cursor-ordering-"));
  const source = join(dir, "opencode.db");
  writeFileSync(source, "{}\n");
  try {
    const log = recordingCursorStore();
    const fullyCommitted = new Set<string>();
    const attempted: string[] = [];

    const collector = (): HarnessCollector => {
      const base = fakeCollector(OPENCODE, {
        batch: true,
        sources: [source],
        watchRoots: [dir],
        parse: (path) =>
          Promise.resolve(
            path === source
              ? Array.from({ length: BATCH_SESSION_COUNT }, (_unused, index) =>
                  makeSession({ sessionId: `batch-${index}` })
                )
              : []
          ),
      });
      return {
        ...base,
        sourceFingerprint: () => FINGERPRINT,
        markSourceImported: () => true,
      };
    };

    const quit = deferred();
    let manager: CollectorManager | null = null;
    let stopped: Promise<void> = Promise.resolve();
    manager = new CollectorManager({
      importer: {
        importSession: (session) => {
          attempted.push(session.sessionId);
          const failed = session.sessionId === FAILED_SESSION_ID;
          const incomplete = INCOMPLETE_SESSION_IDS.has(session.sessionId);
          if (!(failed || incomplete)) {
            fullyCommitted.add(session.sessionId);
          }
          if (attempted.length === IMPORTS_BEFORE_QUIT) {
            stopped = manager?.stop() ?? Promise.resolve();
            quit.resolve();
          }
          return { skipped: false, reactivated: false, failed, incomplete };
        },
      },
      stateDir: dir,
      batchResumeCursorStore: log.store,
      emit: () => {},
      getCollectionMode: () => "watcher",
      cooperativeDelay: noopCooperativeDelay,
      catchupPollMs: null,
      log: () => {},
      watchDirectory: () => fakeFsWatcher(),
      collectors: [collector()],
    });
    manager.start();
    await quit.promise;
    await stopped;

    assert.ok(
      attempted.includes(FAILED_SESSION_ID),
      `the pass must reach the failed session: ${JSON.stringify(attempted)}`
    );
    for (const id of INCOMPLETE_SESSION_IDS) {
      assert.ok(
        attempted.includes(id),
        `the pass must reach the incomplete session ${id}: ${JSON.stringify(attempted)}`
      );
    }
    assert.ok(
      log.payloads.length > 0,
      "the cursor must actually have been written, or there is no crash point to quantify over"
    );

    const checkpointed = checkpointedIds(log.payloads);
    assert.ok(
      checkpointed.length > 0,
      "a written cursor that names no session cannot demonstrate the invariant"
    );
    for (const id of checkpointed) {
      assert.ok(
        fullyCommitted.has(id),
        `every checkpointed session must already be committed in the sink; ${id} was not (checkpointed: ${JSON.stringify([...new Set(checkpointed)])}, committed: ${JSON.stringify([...fullyCommitted])})`
      );
    }
    assert.equal(
      checkpointed.includes(FAILED_SESSION_ID),
      false,
      "a session whose import failed committed nothing and must never be checkpointed"
    );
    for (const id of INCOMPLETE_SESSION_IDS) {
      assert.equal(
        checkpointed.includes(id),
        false,
        `a partially-committed session must never be checkpointed: ${id}`
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ISS-9839 (ISS-9837 C2): stop() does not resolve until the terminal cursor flush has landed", {
  timeout: TEST_CASE_TIMEOUT_MS,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "iss-9839-terminal-flush-"));
  const source = join(dir, "opencode.db");
  writeFileSync(source, "{}\n");
  try {
    const medium = batchResumeCursorMedium();
    const writeReleased = deferred();
    const writeSettled = deferred();
    const events: string[] = [];
    const gatedStore: BatchResumeCursorStore = {
      byteLength: () => medium.port.byteLength(),
      read: () => medium.port.read(),
      write: async (payload) => {
        events.push("write-started");
        await writeReleased.promise;
        await medium.port.write(payload);
        events.push("write-landed");
        writeSettled.resolve();
      },
    };

    const quit = deferred();
    let manager: CollectorManager | null = null;
    let stopping: Promise<void> = Promise.resolve();
    manager = new CollectorManager({
      importer: (() => {
        let imported = 0;
        return {
          importSession: () => {
            imported += 1;
            if (imported === IMPORTS_BEFORE_QUIT) {
              stopping = (manager?.stop() ?? Promise.resolve()).then(() => {
                events.push("stop-resolved");
              });
              quit.resolve();
            }
            return { skipped: false, reactivated: false };
          },
        };
      })(),
      stateDir: dir,
      batchResumeCursorStore: gatedStore,
      emit: () => {},
      getCollectionMode: () => "watcher",
      cooperativeDelay: noopCooperativeDelay,
      catchupPollMs: null,
      log: () => {},
      watchDirectory: () => fakeFsWatcher(),
      collectors: [
        (() => {
          const base = fakeCollector(OPENCODE, {
            batch: true,
            sources: [source],
            watchRoots: [dir],
            parse: (path) =>
              Promise.resolve(
                path === source
                  ? Array.from(
                      { length: BATCH_SESSION_COUNT },
                      (_unused, index) =>
                        makeSession({ sessionId: `batch-${index}` })
                    )
                  : []
              ),
          });
          return {
            ...base,
            sourceFingerprint: () => FINGERPRINT,
            markSourceImported: () => true,
          };
        })(),
      ],
    });
    manager.start();
    await quit.promise;
    writeReleased.resolve();
    await stopping;
    await writeSettled.promise;

    assert.deepEqual(
      events,
      ["write-started", "write-landed", "stop-resolved"],
      "the quit path must await its checkpoint: a stop() that resolves between the two write events has handed the process back with the cursor still in flight"
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
