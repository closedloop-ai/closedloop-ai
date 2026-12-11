import assert from "node:assert/strict";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vitest";
import { CollectorManager } from "../src/main/collectors/engine/collector-manager.js";
import type { ImportResult } from "../src/main/dashboard/agent-dashboard-db-types.js";
import { deferred } from "./deferred.js";
import { fakeCollector, makeSession } from "./normalized-session-test-utils.js";
import { waitForCondition } from "./wait-for-condition.js";

const TEST_IMPORT_TIMEOUT_MS = 40;
const WAIT_TIMEOUT_MS = 4000;

async function noopCooperativeDelay(): Promise<void> {}

function waitUntil(predicate: () => boolean): Promise<void> {
  return waitForCondition(
    predicate,
    WAIT_TIMEOUT_MS,
    5,
    "timed out waiting for the import loop to advance"
  );
}

test("ISS-4410: a wedged first-session import does not stall the boot import; the loop advances to later sources", async () => {
  const dir = mkdtempSync(join(tmpdir(), "iss-4410-import-timeout-"));
  const wedgedSource = join(dir, "wedged.jsonl");
  const goodSource = join(dir, "good.jsonl");
  writeFileSync(wedgedSource, "{}\n");
  writeFileSync(goodSource, "{}\n");
  utimesSync(goodSource, new Date(1_000_000), new Date(1_000_000));
  utimesSync(wedgedSource, new Date(2_000_000), new Date(2_000_000));

  const wedged = deferred<ImportResult>();
  const importAttempts: string[] = [];
  const completedImports: string[] = [];

  try {
    const manager = new CollectorManager({
      importer: {
        importSession: (session) => {
          importAttempts.push(session.sessionId);
          if (session.sessionId === "wedged-session") {
            return wedged.promise;
          }
          completedImports.push(session.sessionId);
          return { skipped: false, reactivated: false };
        },
      },
      stateDir: dir,
      emit: () => {},
      getCollectionMode: () => "watcher",
      cooperativeDelay: noopCooperativeDelay,
      historicalImportSessionTimeoutMs: TEST_IMPORT_TIMEOUT_MS,
      collectors: [
        fakeCollector("claude", {
          sources: [wedgedSource, goodSource],
          sessionIdForSource: (source) =>
            source === wedgedSource ? "wedged-session" : "good-session",
          parse: (source) =>
            Promise.resolve([
              makeSession({
                sessionId:
                  source === wedgedSource ? "wedged-session" : "good-session",
              }),
            ]),
        }),
      ],
    });

    manager.start();
    await waitUntil(() => completedImports.includes("good-session"));
    await manager.stop();
    wedged.resolve({ skipped: false, reactivated: false });

    assert.ok(
      importAttempts.includes("wedged-session"),
      "the wedged first source's session import was attempted"
    );
    assert.deepEqual(completedImports, ["good-session"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ISS-4410: the wedged source is left unmarked so it retries on the next launch; a clean pass imports it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "iss-4410-retry-"));
  const wedgedSource = join(dir, "wedged.jsonl");
  writeFileSync(wedgedSource, "{}\n");

  const wedged = deferred<ImportResult>();
  let firstPassResolved = false;
  const secondPassImports: string[] = [];

  try {
    const firstManager = new CollectorManager({
      importer: {
        importSession: (session) => {
          if (!firstPassResolved) {
            return wedged.promise;
          }
          secondPassImports.push(session.sessionId);
          return { skipped: false, reactivated: false };
        },
      },
      stateDir: dir,
      emit: () => {},
      getCollectionMode: () => "watcher",
      cooperativeDelay: noopCooperativeDelay,
      historicalImportSessionTimeoutMs: TEST_IMPORT_TIMEOUT_MS,
      collectors: [
        fakeCollector("claude", {
          sources: [wedgedSource],
          sessionIdForSource: () => "wedged-session",
          parse: () =>
            Promise.resolve([makeSession({ sessionId: "wedged-session" })]),
        }),
      ],
    });

    firstManager.start();
    await new Promise((resolve) =>
      setTimeout(resolve, TEST_IMPORT_TIMEOUT_MS * 6)
    );
    await firstManager.stop();
    wedged.resolve({ skipped: false, reactivated: false });

    firstPassResolved = true;
    const secondManager = new CollectorManager({
      importer: {
        importSession: (session) => {
          secondPassImports.push(session.sessionId);
          return { skipped: false, reactivated: false };
        },
      },
      stateDir: dir,
      emit: () => {},
      getCollectionMode: () => "watcher",
      cooperativeDelay: noopCooperativeDelay,
      historicalImportSessionTimeoutMs: TEST_IMPORT_TIMEOUT_MS,
      collectors: [
        fakeCollector("claude", {
          sources: [wedgedSource],
          sessionIdForSource: () => "wedged-session",
          parse: () =>
            Promise.resolve([makeSession({ sessionId: "wedged-session" })]),
        }),
      ],
    });

    secondManager.start();
    await waitUntil(() => secondPassImports.includes("wedged-session"));
    await secondManager.stop();

    assert.ok(
      secondPassImports.includes("wedged-session"),
      "the previously-wedged source was re-attempted (not marked seen) and imported on the clean pass"
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ISS-4410 (whitlockk review): a genuine importSession rejection aborts the harness pass instead of a per-source retry storm", async () => {
  const dir = mkdtempSync(join(tmpdir(), "iss-4410-reject-"));
  const rejectingSource = join(dir, "rejecting.jsonl");
  const laterSource = join(dir, "later.jsonl");
  writeFileSync(rejectingSource, "{}\n");
  writeFileSync(laterSource, "{}\n");
  utimesSync(laterSource, new Date(1_000_000), new Date(1_000_000));
  utimesSync(rejectingSource, new Date(2_000_000), new Date(2_000_000));

  const importAttempts: string[] = [];

  try {
    const manager = new CollectorManager({
      importer: {
        importSession: (session) => {
          importAttempts.push(session.sessionId);
          if (session.sessionId === "rejecting-session") {
            return Promise.reject(new Error("db-host write connection lost"));
          }
          return { skipped: false, reactivated: false };
        },
      },
      stateDir: dir,
      emit: () => {},
      getCollectionMode: () => "watcher",
      cooperativeDelay: noopCooperativeDelay,
      historicalImportSessionTimeoutMs: TEST_IMPORT_TIMEOUT_MS,
      collectors: [
        fakeCollector("claude", {
          sources: [rejectingSource, laterSource],
          sessionIdForSource: (source) =>
            source === rejectingSource ? "rejecting-session" : "later-session",
          parse: (source) =>
            Promise.resolve([
              makeSession({
                sessionId:
                  source === rejectingSource
                    ? "rejecting-session"
                    : "later-session",
              }),
            ]),
        }),
      ],
    });

    manager.start();
    await waitUntil(() => importAttempts.includes("rejecting-session"));
    await new Promise((resolve) =>
      setTimeout(resolve, TEST_IMPORT_TIMEOUT_MS * 4)
    );
    await manager.stop();

    assert.ok(
      importAttempts.includes("rejecting-session"),
      "the rejecting source's import was attempted"
    );
    assert.ok(
      !importAttempts.includes("later-session"),
      "a genuine rejection aborted the pass — the later source was NOT imported this pass (no per-source retry storm)"
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ISS-4410 (whitlockk review): a synchronous importer throw aborts without logging a bogus timeout", async () => {
  const dir = mkdtempSync(join(tmpdir(), "iss-4410-sync-throw-"));
  const source = join(dir, "sync-throw.jsonl");
  writeFileSync(source, "{}\n");

  const logs: string[] = [];
  const importAttempts: string[] = [];

  try {
    const manager = new CollectorManager({
      importer: {
        importSession: (session) => {
          importAttempts.push(session.sessionId);
          throw new Error("synchronous db-host failure");
        },
      },
      stateDir: dir,
      emit: () => {},
      log: (message) => logs.push(message),
      getCollectionMode: () => "watcher",
      cooperativeDelay: noopCooperativeDelay,
      historicalImportSessionTimeoutMs: TEST_IMPORT_TIMEOUT_MS,
      collectors: [
        fakeCollector("claude", {
          sources: [source],
          sessionIdForSource: () => "sync-throw-session",
          parse: () =>
            Promise.resolve([makeSession({ sessionId: "sync-throw-session" })]),
        }),
      ],
    });

    manager.start();
    await waitUntil(() => importAttempts.includes("sync-throw-session"));
    await new Promise((resolve) =>
      setTimeout(resolve, TEST_IMPORT_TIMEOUT_MS * 6)
    );
    await manager.stop();

    assert.ok(
      importAttempts.includes("sync-throw-session"),
      "the throwing source's import was attempted"
    );
    assert.ok(
      !logs.some((line) => line.includes("exceeded")),
      "a synchronous throw cleared the bound's timer — no bogus timeout was logged"
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
