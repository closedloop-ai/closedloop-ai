import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test } from "vitest";
import { importSessionBounded } from "../src/main/collectors/engine/bounded-import-session.js";
import { CollectorManager } from "../src/main/collectors/engine/collector-manager.js";
import type {
  Importer,
  ImportResult,
} from "../src/main/dashboard/agent-dashboard-db-types.js";
import {
  createWriteQueue,
  WriteQueueCancelOutcome,
} from "../src/main/database/write-queue.js";
import { SourceTimeoutStage } from "../src/shared/ingest-quarantine-contract.js";
import { deferred } from "./deferred.js";
import { createMemoryIngestStoreProvider } from "./ingest-store-test-utils.js";
import { fakeCollector, makeSession } from "./normalized-session-test-utils.js";

const TEST_IMPORT_TIMEOUT_MS = 40;
const TEST_MAX_ATTEMPTS = 3;
const TEST_CASE_TIMEOUT_MS = 15_000;
const WEDGED_SESSION_ID = "wedged";

function sessionIdOf(source: string): string {
  return basename(source, ".jsonl");
}

async function noopCooperativeDelay(): Promise<void> {}

const ingestStoresByStateDir = new Map<
  string,
  ReturnType<typeof createMemoryIngestStoreProvider>
>();

function ingestStoresFor(
  stateDir: string
): ReturnType<typeof createMemoryIngestStoreProvider> {
  const existing = ingestStoresByStateDir.get(stateDir);
  if (existing) {
    return existing;
  }
  const created = createMemoryIngestStoreProvider();
  ingestStoresByStateDir.set(stateDir, created);
  return created;
}

async function runPass(
  stateDir: string,
  sources: string[],
  importSession: Importer["importSession"],
  batch = false,
  cancelInFlightWrite?: Importer["cancelInFlightWrite"]
): Promise<number> {
  const parse = (source: string) =>
    Promise.resolve([makeSession({ sessionId: sessionIdOf(source) })]);
  const bootComplete = deferred<void>();
  const manager = new CollectorManager({
    onBootImportComplete: () => bootComplete.resolve(),
    importer: {
      importSession,
      ...(cancelInFlightWrite ? { cancelInFlightWrite } : {}),
    },
    stateDir,
    ingestStores: ingestStoresFor(stateDir).provider,
    emit: () => {},
    getCollectionMode: () => "watcher",
    cooperativeDelay: noopCooperativeDelay,
    historicalImportSessionTimeoutMs: TEST_IMPORT_TIMEOUT_MS,
    parseQuarantineMaxAttempts: TEST_MAX_ATTEMPTS,
    collectors: [
      batch
        ? fakeCollector("opencode", { batch: true, parse, sources })
        : fakeCollector("claude", {
            parse,
            sessionIdForSource: sessionIdOf,
            sources,
          }),
    ],
  });
  try {
    manager.start();
    await bootComplete.promise;
    return manager.getIngestProgress().quarantinedCount;
  } finally {
    await manager.stop();
  }
}

function wedgedImporter(attempts: string[]): {
  importSession: Importer["importSession"];
  release: () => void;
} {
  const pending = deferred<ImportResult>();
  return {
    importSession: (session) => {
      attempts.push(session.sessionId);
      if (session.sessionId === WEDGED_SESSION_ID) {
        return pending.promise;
      }
      return { skipped: false, reactivated: false };
    },
    release: () => pending.resolve({ skipped: false, reactivated: false }),
  };
}

function wedgedAttempts(attempts: string[]): number {
  return attempts.filter((id) => id === WEDGED_SESSION_ID).length;
}

test("ISS-6115: an import that keeps timing out is quarantined after its attempt budget, and the backlog then drains", {
  timeout: TEST_CASE_TIMEOUT_MS,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "iss-6115-budget-"));
  const wedgedSource = join(dir, `${WEDGED_SESSION_ID}.jsonl`);
  const goodSource = join(dir, "good.jsonl");
  writeFileSync(wedgedSource, "{}\n");
  writeFileSync(goodSource, "{}\n");
  const sources = [wedgedSource, goodSource];
  const attempts: string[] = [];
  const releases: Array<() => void> = [];

  try {
    const counts: number[] = [];
    for (let pass = 0; pass < TEST_MAX_ATTEMPTS; pass++) {
      const wedged = wedgedImporter(attempts);
      releases.push(wedged.release);
      counts.push(await runPass(dir, sources, wedged.importSession));
    }

    assert.equal(
      wedgedAttempts(attempts),
      TEST_MAX_ATTEMPTS,
      `the wedged source was attempted once per pass: ${JSON.stringify(attempts)}`
    );
    assert.deepEqual(
      counts,
      [0, 0, 1],
      "only the threshold attempt quarantines the source"
    );

    const wedgedAgain = wedgedImporter(attempts);
    releases.push(wedgedAgain.release);
    const afterQuarantine = await runPass(
      dir,
      sources,
      wedgedAgain.importSession
    );
    assert.equal(
      wedgedAttempts(attempts),
      TEST_MAX_ATTEMPTS,
      "a quarantined source is not re-attempted at full cost"
    );
    assert.equal(
      afterQuarantine,
      1,
      "the quarantine survives the process and still reports through getIngestProgress"
    );

    const entries =
      ingestStoresFor(dir).catchupCache("claude").peek()?.entries ?? {};
    assert.ok(
      Object.hasOwn(entries, goodSource),
      `the healthy source was marked seen: ${JSON.stringify(entries)}`
    );
    assert.ok(
      !Object.hasOwn(entries, wedgedSource),
      `the quarantined source was NOT marked seen: ${JSON.stringify(entries)}`
    );
  } finally {
    for (const release of releases) {
      release();
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ISS-7257: a write that COMMITS after the bound marks its source and is never charged; a wedged neighbour still quarantines", {
  timeout: TEST_CASE_TIMEOUT_MS,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "iss-7257-committed-"));
  const committedSource = join(dir, "committed.jsonl");
  const wedgedSource = join(dir, `${WEDGED_SESSION_ID}.jsonl`);
  writeFileSync(committedSource, "{}\n");
  writeFileSync(wedgedSource, "{}\n");
  const sources = [committedSource, wedgedSource];
  const releases: Array<() => void> = [];

  try {
    const counts: number[] = [];
    for (let pass = 0; pass < TEST_MAX_ATTEMPTS; pass++) {
      const writes = new Map<
        string,
        ReturnType<typeof deferred<ImportResult>>
      >();
      releases.push(() => {
        for (const write of writes.values()) {
          write.resolve({ skipped: false, reactivated: false });
        }
      });
      counts.push(
        await runPass(
          dir,
          sources,
          (session) => {
            const write = deferred<ImportResult>();
            writes.set(session.sessionId, write);
            return write.promise;
          },
          false,
          (sessionId) => {
            if (sessionId === sessionIdOf(committedSource)) {
              writes
                .get(sessionId)
                ?.resolve({ skipped: false, reactivated: false });
            }
            return WriteQueueCancelOutcome.None;
          }
        )
      );
    }

    assert.deepEqual(
      counts,
      [0, 0, 1],
      "the committed source is never charged; the wedged one still quarantines"
    );

    const entries =
      ingestStoresFor(dir).catchupCache("claude").peek()?.entries ?? {};
    assert.ok(
      Object.hasOwn(entries, committedSource),
      `the committed source was marked seen: ${JSON.stringify(entries)}`
    );
    assert.ok(
      !Object.hasOwn(entries, wedgedSource),
      `the wedged source was NOT marked seen: ${JSON.stringify(entries)}`
    );

    const storeEntries = (ingestStoresFor(dir).parseQuarantine("claude").peek()
      ?.entries ?? {}) as Record<string, Record<string, unknown>>;
    assert.deepEqual(
      Object.keys(storeEntries),
      [wedgedSource],
      `only the wedged source is charged: ${JSON.stringify(storeEntries)}`
    );
    const wedgedEntry = storeEntries[wedgedSource];
    assert.deepEqual(
      {
        attempts: wedgedEntry?.attempts,
        quarantined: wedgedEntry?.quarantined,
        stage: wedgedEntry?.stage,
      },
      {
        attempts: 3,
        quarantined: true,
        stage: SourceTimeoutStage.Import,
      },
      `the wedged source spent its whole budget: ${JSON.stringify(wedgedEntry)}`
    );
  } finally {
    for (const release of releases) {
      release();
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ISS-6115: a batch store is exempt from the budget — one wedged session must not quarantine the whole harness", {
  timeout: TEST_CASE_TIMEOUT_MS,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "iss-6115-batch-"));
  const store = join(dir, `${WEDGED_SESSION_ID}.jsonl`);
  writeFileSync(store, "{}\n");
  const attempts: string[] = [];
  const releases: Array<() => void> = [];

  try {
    const counts: number[] = [];
    for (let pass = 0; pass < TEST_MAX_ATTEMPTS + 1; pass++) {
      const wedged = wedgedImporter(attempts);
      releases.push(wedged.release);
      counts.push(await runPass(dir, [store], wedged.importSession, true));
    }

    assert.deepEqual(
      counts,
      [0, 0, 0, 0],
      "a batch store is never quarantined by the import bound"
    );
    assert.equal(
      attempts.length,
      TEST_MAX_ATTEMPTS + 1,
      "and its remaining sessions keep being offered to the importer"
    );
  } finally {
    for (const release of releases) {
      release();
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ISS-12036: a source whose import stays incomplete every pass is quarantined", {
  timeout: TEST_CASE_TIMEOUT_MS,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "iss-12036-incomplete-"));
  const source = join(dir, `${WEDGED_SESSION_ID}.jsonl`);
  writeFileSync(source, "{}\n");
  const attempts: string[] = [];
  const incompleteImport: Importer["importSession"] = (session) => {
    attempts.push(session.sessionId);
    return { skipped: false, reactivated: false, incomplete: true };
  };

  try {
    const counts: number[] = [];
    for (let pass = 0; pass < TEST_MAX_ATTEMPTS; pass++) {
      counts.push(await runPass(dir, [source], incompleteImport));
    }
    assert.deepEqual(
      counts,
      [0, 0, 1],
      "the budget is spent over three passes and the third quarantines"
    );

    const attemptsAtQuarantine = attempts.length;
    await runPass(dir, [source], incompleteImport);
    assert.equal(
      attempts.length,
      attemptsAtQuarantine,
      "a quarantined source is not offered again"
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ISS-6115: a pass that LANDED the source clears the tally", {
  timeout: TEST_CASE_TIMEOUT_MS,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "iss-6115-clear-"));
  const source = join(dir, `${WEDGED_SESSION_ID}.jsonl`);
  writeFileSync(source, "{}\n");
  const attempts: string[] = [];
  const releases: Array<() => void> = [];

  try {
    for (let pass = 0; pass < TEST_MAX_ATTEMPTS - 1; pass++) {
      const wedged = wedgedImporter(attempts);
      releases.push(wedged.release);
      await runPass(dir, [source], wedged.importSession);
    }

    await runPass(dir, [source], () => ({
      skipped: false,
      reactivated: false,
    }));

    const wedgedAgain = wedgedImporter(attempts);
    releases.push(wedgedAgain.release);
    assert.equal(
      await runPass(dir, [source], wedgedAgain.importSession),
      0,
      "the next timeout is attempt 1 of the budget again, not the threshold"
    );
  } finally {
    for (const release of releases) {
      release();
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ISS-12036: a byte-identical re-offer never charges the budget", {
  timeout: TEST_CASE_TIMEOUT_MS,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "iss-12036-unchanged-"));
  const source = join(dir, `${WEDGED_SESSION_ID}.jsonl`);
  writeFileSync(source, "{}\n");
  const attempts: string[] = [];
  const noOpImport: Importer["importSession"] = (session) => {
    attempts.push(session.sessionId);
    return { skipped: true, reactivated: false, unchanged: true };
  };

  try {
    const counts: number[] = [];
    for (let pass = 0; pass < TEST_MAX_ATTEMPTS + 1; pass++) {
      counts.push(await runPass(dir, [source], noOpImport));
      const stat = statSync(source);
      utimesSync(source, stat.atime, new Date(stat.mtimeMs + 1000));
    }
    assert.deepEqual(
      counts,
      [0, 0, 0, 0],
      "nothing was left unlanded, so nothing is ever charged"
    );
    assert.equal(
      attempts.length,
      TEST_MAX_ATTEMPTS + 1,
      "the source is offered on every pass and never quarantined"
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ISS-6115: a genuine import rejection is never charged against the attempt budget", {
  timeout: TEST_CASE_TIMEOUT_MS,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "iss-6115-reject-"));
  const source = join(dir, "rejecting.jsonl");
  writeFileSync(source, "{}\n");
  const attempts: string[] = [];

  try {
    const counts: number[] = [];
    for (let pass = 0; pass < TEST_MAX_ATTEMPTS + 1; pass++) {
      counts.push(
        await runPass(dir, [source], (session) => {
          attempts.push(session.sessionId);
          return Promise.reject(new Error("db-host write connection lost"));
        })
      );
    }

    assert.deepEqual(
      counts,
      [0, 0, 0, 0],
      "a rejecting source is never quarantined"
    );
    assert.equal(
      attempts.length,
      TEST_MAX_ATTEMPTS + 1,
      "and it is still retried on every pass once the host recovers"
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ISS-6115: a rejection pass CLEARS the tally — timeout, timeout, rejection, timeout must not quarantine", {
  timeout: TEST_CASE_TIMEOUT_MS,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "iss-6115-reject-clears-"));
  const source = join(dir, `${WEDGED_SESSION_ID}.jsonl`);
  writeFileSync(source, "{}\n");
  const attempts: string[] = [];
  const releases: Array<() => void> = [];

  try {
    const timeoutPass = async (): Promise<number> => {
      const wedged = wedgedImporter(attempts);
      releases.push(wedged.release);
      return await runPass(dir, [source], wedged.importSession);
    };

    assert.equal(await timeoutPass(), 0, "pass 1 (timeout) is below budget");
    assert.equal(await timeoutPass(), 0, "pass 2 (timeout) is below budget");

    const rejected = await runPass(dir, [source], (session) => {
      attempts.push(session.sessionId);
      return Promise.reject(new Error("db-host write connection lost"));
    });
    assert.equal(rejected, 0, "a rejection never quarantines on its own");

    assert.equal(
      await timeoutPass(),
      0,
      "the timeout after a rejection is attempt 1 of the budget, not the threshold"
    );

    assert.equal(await timeoutPass(), 0, "attempt 2 of the fresh budget");
    assert.equal(
      await timeoutPass(),
      1,
      "and the third consecutive timeout still quarantines"
    );
  } finally {
    for (const release of releases) {
      release();
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ISS-6115: a changed transcript re-admits a quarantined source", {
  timeout: TEST_CASE_TIMEOUT_MS,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "iss-6115-refresh-"));
  const source = join(dir, `${WEDGED_SESSION_ID}.jsonl`);
  writeFileSync(source, "{}\n");
  const attempts: string[] = [];
  const releases: Array<() => void> = [];

  try {
    for (let pass = 0; pass < TEST_MAX_ATTEMPTS; pass++) {
      const wedged = wedgedImporter(attempts);
      releases.push(wedged.release);
      await runPass(dir, [source], wedged.importSession);
    }
    assert.equal(attempts.length, TEST_MAX_ATTEMPTS, "the source quarantined");

    writeFileSync(source, '{}\n{"grown":true}\n');
    const grown = statSync(source);
    utimesSync(source, grown.atime, new Date(grown.mtimeMs + 60_000));

    const imported: string[] = [];
    const count = await runPass(dir, [source], (session) => {
      attempts.push(session.sessionId);
      imported.push(session.sessionId);
      return { skipped: false, reactivated: false };
    });

    assert.deepEqual(
      imported,
      [WEDGED_SESSION_ID],
      "the changed source was re-attempted and imported"
    );
    assert.equal(
      count,
      0,
      "and the stale quarantine entry was discarded rather than left counting"
    );
  } finally {
    for (const release of releases) {
      release();
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ISS-6115: a healthy source queued behind a wedged write is NOT charged for the wait", {
  timeout: TEST_CASE_TIMEOUT_MS,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "iss-6115-queue-wait-"));
  const poisonSource = join(dir, "poison.jsonl");
  const waiterSource = join(dir, "waiter.jsonl");
  writeFileSync(poisonSource, "{}\n");
  writeFileSync(waiterSource, "{}\n");
  utimesSync(waiterSource, new Date(1_000_000), new Date(1_000_000));
  utimesSync(poisonSource, new Date(2_000_000), new Date(2_000_000));
  const releases: Array<() => void> = [];

  try {
    const counts: number[] = [];
    for (let pass = 0; pass < TEST_MAX_ATTEMPTS; pass++) {
      const queue = createWriteQueue();
      const wedgedWrite = deferred<ImportResult>();
      releases.push(() =>
        wedgedWrite.resolve({ skipped: false, reactivated: false })
      );
      counts.push(
        await runPass(
          dir,
          [poisonSource, waiterSource],
          (session) =>
            queue.run(() => {
              if (session.sessionId === "poison") {
                return wedgedWrite.promise;
              }
              return Promise.resolve({ skipped: false, reactivated: false });
            }, session.sessionId),
          false,
          (sessionId, reason) => queue.cancel(sessionId, reason)
        )
      );
    }

    assert.deepEqual(
      counts,
      [0, 0, 1],
      "the poison source — whose own write held the writer — is quarantined on the threshold pass"
    );
    const offered: string[] = [];
    assert.equal(
      await runPass(dir, [poisonSource, waiterSource], (session) => {
        offered.push(session.sessionId);
        return { skipped: false, reactivated: false };
      }),
      1,
      "exactly one source is quarantined"
    );
    assert.deepEqual(
      offered,
      ["waiter"],
      "the queue waiter is still retried; only the poison source was skipped"
    );
  } finally {
    for (const release of releases) {
      release();
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ISS-6115: importSessionBounded reports the TIMEOUT branch only — not a genuine failed result or rejection", {
  timeout: TEST_CASE_TIMEOUT_MS,
}, async () => {
  const importer = (result: () => Promise<ImportResult>): Importer =>
    ({ importSession: result }) as unknown as Importer;
  const session = makeSession({ sessionId: WEDGED_SESSION_ID });
  const noop = () => {};

  let timeouts = 0;
  const timedOut = await importSessionBounded(
    importer(() => new Promise<ImportResult>(() => undefined)),
    noop,
    session,
    "claude",
    "/tmp/wedged.jsonl",
    20,
    () => {
      timeouts += 1;
    }
  );
  assert.equal(timedOut.failed, true);
  assert.equal(timeouts, 1, "the timeout branch reported exactly once");

  let failedReports = 0;
  const failed = await importSessionBounded(
    importer(() =>
      Promise.resolve({ skipped: false, reactivated: false, failed: true })
    ),
    noop,
    session,
    "claude",
    "/tmp/failed.jsonl",
    5000,
    () => {
      failedReports += 1;
    }
  );
  assert.equal(failed.failed, true);
  assert.equal(failedReports, 0, "a genuine failed result is not a timeout");

  let rejectionReports = 0;
  await assert.rejects(
    importSessionBounded(
      importer(() =>
        Promise.reject(new Error("db-host write connection lost"))
      ),
      noop,
      session,
      "claude",
      "/tmp/rejecting.jsonl",
      5000,
      () => {
        rejectionReports += 1;
      }
    )
  );
  assert.equal(rejectionReports, 0, "a rejection is not a timeout");
});
