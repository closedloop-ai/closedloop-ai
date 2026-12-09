import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vitest";
import { CollectorManager } from "../src/main/collectors/engine/collector-manager.js";
import type { BatchResumeCursorStore } from "../src/main/collectors/engine/collector-manager-batch-resume.js";
import type { HarnessCollector } from "../src/main/collectors/types.js";
import { DbHostClient } from "../src/main/database/db-host/db-host-client.js";
import {
  type DbHostRequest,
  DbHostRequestKind,
  DbHostResponseKind,
} from "../src/main/database/db-host/db-host-protocol.js";
import { DB_HOST_STORE_OP_PREFIX } from "../src/main/database/db-host/db-host-store-op-registry.js";
import { createIngestBatchResumeCursorStore } from "../src/main/database/ingest-batch-resume-cursor-store.js";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import type {
  DbHostChildListenerArgs,
  DbHostChildMessageListener,
} from "./db-host-fake-child-support.js";
import { deferred } from "./deferred.js";
import {
  runIngestBatchResumeCursorStoreOp,
  sqliteBatchResumeCursorStore,
} from "./helpers/batch-resume-cursor-fixtures.js";
import {
  fakeFsWatcher,
  noopCooperativeDelay,
} from "./helpers/collector-manager-fixtures.js";
import { fakeCollector, makeSession } from "./normalized-session-test-utils.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const BATCH_SESSION_COUNT = 40;
const IMPORTS_BEFORE_QUIT = 15;
const TEST_CASE_TIMEOUT_MS = 15_000;

const OPENCODE = "opencode";
const FINGERPRINT_BEFORE_QUIT = "opencode.db:1000:512";
const FINGERPRINT_AFTER_EDIT = "opencode.db:2000:640";

type CursorMedium = {
  store: BatchResumeCursorStore;
  keys: () => Promise<string[]>;
  close: () => Promise<void>;
};

async function openCursorMedium(): Promise<CursorMedium> {
  const { db, prisma, close } = await openTestPrisma();
  return {
    store: sqliteBatchResumeCursorStore(prisma),
    keys: async () => {
      const rows = await db.query<{ cursors: string }>(
        'SELECT "cursors" FROM "ingest_batch_resume_cursor"'
      );
      const cursors = rows.rows.at(0)?.cursors;
      if (cursors === undefined) {
        throw new Error("no batch resume cursor row was ever persisted");
      }
      return Object.keys(JSON.parse(cursors) as Record<string, unknown>);
    },
    close,
  };
}

type TwoProcessRun = {
  importedIds: string[];
  residualCursorKeys: string[];
  importsAtQuit: number;
};

async function runQuitAndRelaunch(
  dir: string,
  fingerprintAfterQuit: string,
  medium: CursorMedium
): Promise<TwoProcessRun> {
  const store = join(dir, "opencode.db");
  writeFileSync(store, "{}\n");
  const importedIds: string[] = [];
  let fingerprint = FINGERPRINT_BEFORE_QUIT;

  const buildCollector = (): HarnessCollector => {
    const base = fakeCollector(OPENCODE, {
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
    return {
      ...base,
      sourceFingerprint: () => fingerprint,
      markSourceImported: () => true,
    };
  };

  const quit = deferred();
  let firstManager: CollectorManager | null = null;
  let firstStopped: Promise<void> = Promise.resolve();
  firstManager = new CollectorManager({
    importer: {
      importSession: (session) => {
        importedIds.push(session.sessionId);
        if (importedIds.length === IMPORTS_BEFORE_QUIT) {
          firstStopped = firstManager?.stop() ?? Promise.resolve();
          quit.resolve();
        }
        return { skipped: false, reactivated: false };
      },
    },
    stateDir: dir,
    batchResumeCursorStore: medium.store,
    emit: () => {},
    getCollectionMode: () => "watcher",
    cooperativeDelay: noopCooperativeDelay,
    catchupPollMs: null,
    log: () => {},
    watchDirectory: () => fakeFsWatcher(),
    collectors: [buildCollector()],
  });
  firstManager.start();
  await quit.promise;
  await firstStopped;

  const importsAtQuit = importedIds.length;
  fingerprint = fingerprintAfterQuit;

  const bootComplete = deferred();
  const secondManager = new CollectorManager({
    importer: {
      importSession: (session) => {
        importedIds.push(session.sessionId);
        return { skipped: false, reactivated: false };
      },
    },
    stateDir: dir,
    batchResumeCursorStore: medium.store,
    emit: () => {},
    getCollectionMode: () => "watcher",
    cooperativeDelay: noopCooperativeDelay,
    catchupPollMs: null,
    log: () => {},
    onBootImportComplete: () => bootComplete.resolve(),
    watchDirectory: () => fakeFsWatcher(),
    collectors: [buildCollector()],
  });
  secondManager.start();
  await bootComplete.promise;
  await secondManager.stop();

  return {
    importedIds: importedIds.filter((id) => id.startsWith("batch-")),
    residualCursorKeys: await medium.keys(),
    importsAtQuit,
  };
}

test("ISS-5161: a batch backfill interrupted by a quit resumes in the next process instead of replaying the store", {
  timeout: TEST_CASE_TIMEOUT_MS,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "iss-5161-batch-resume-"));
  const medium = await openCursorMedium();
  try {
    const run = await runQuitAndRelaunch(dir, FINGERPRINT_BEFORE_QUIT, medium);

    assert.equal(
      new Set(run.importedIds).size,
      BATCH_SESSION_COUNT,
      "every session in the store must end up imported across the two processes"
    );
    assert.equal(
      run.importedIds.length,
      BATCH_SESSION_COUNT + 1,
      `the resumed process may replay only the session in flight at the quit: ${run.importedIds.length} writes for ${BATCH_SESSION_COUNT} sessions`
    );
    assert.deepEqual(
      run.residualCursorKeys,
      [],
      "a completed source must leave no cursor behind"
    );
  } finally {
    await medium.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ISS-5161: a store edited while the app was closed is replayed in full, never fast-forwarded", {
  timeout: TEST_CASE_TIMEOUT_MS,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "iss-5161-batch-resume-moved-"));
  const medium = await openCursorMedium();
  try {
    const run = await runQuitAndRelaunch(dir, FINGERPRINT_AFTER_EDIT, medium);

    assert.equal(
      new Set(run.importedIds).size,
      BATCH_SESSION_COUNT,
      "every session in the store must still end up imported"
    );
    assert.equal(
      run.importedIds.length,
      BATCH_SESSION_COUNT + IMPORTS_BEFORE_QUIT,
      "a moved store must degrade to a full replay, so no edited session is skipped"
    );
    assert.equal(
      run.importedIds.filter((id) => id === "batch-0").length,
      2,
      "the session a stale cursor would have skipped must be re-imported"
    );
  } finally {
    await medium.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

async function runQuitParseFailureRelaunch(
  dir: string,
  medium: CursorMedium
): Promise<{
  importedIds: string[];
  cursorKeysAfterFailure: string[];
}> {
  const store = join(dir, "opencode.db");
  writeFileSync(store, "{}\n");
  const importedIds: string[] = [];

  const buildCollector = (parseThrows: boolean): HarnessCollector => {
    const base = fakeCollector(OPENCODE, {
      batch: true,
      sources: [store],
      watchRoots: [dir],
      parse: (source) => {
        if (parseThrows) {
          return Promise.reject(new Error("SQLITE_BUSY: database is locked"));
        }
        return Promise.resolve(
          source === store
            ? Array.from({ length: BATCH_SESSION_COUNT }, (_unused, index) =>
                makeSession({ sessionId: `batch-${index}` })
              )
            : []
        );
      },
    });
    return {
      ...base,
      sourceFingerprint: () => FINGERPRINT_BEFORE_QUIT,
      markSourceImported: () => true,
    };
  };

  const managerOptions = (collector: HarnessCollector) => ({
    stateDir: dir,
    batchResumeCursorStore: medium.store,
    emit: () => {},
    getCollectionMode: () => "watcher" as const,
    cooperativeDelay: noopCooperativeDelay,
    catchupPollMs: null,
    log: () => {},
    watchDirectory: () => fakeFsWatcher(),
    collectors: [collector],
  });
  const recordImport = {
    importSession: (session: { sessionId: string }) => {
      importedIds.push(session.sessionId);
      return { skipped: false, reactivated: false };
    },
  };

  const quit = deferred();
  let firstManager: CollectorManager | null = null;
  let firstStopped: Promise<void> = Promise.resolve();
  firstManager = new CollectorManager({
    ...managerOptions(buildCollector(false)),
    importer: {
      importSession: (session) => {
        importedIds.push(session.sessionId);
        if (importedIds.length === IMPORTS_BEFORE_QUIT) {
          firstStopped = firstManager?.stop() ?? Promise.resolve();
          quit.resolve();
        }
        return { skipped: false, reactivated: false };
      },
    },
  });
  firstManager.start();
  await quit.promise;
  await firstStopped;

  const failedBoot = deferred();
  const failingManager = new CollectorManager({
    ...managerOptions(buildCollector(true)),
    importer: recordImport,
    onBootImportComplete: () => failedBoot.resolve(),
  });
  failingManager.start();
  await failedBoot.promise;
  await failingManager.stop();

  const cursorKeysAfterFailure = await medium.keys();

  const recoveredBoot = deferred();
  const recoveringManager = new CollectorManager({
    ...managerOptions(buildCollector(false)),
    importer: recordImport,
    onBootImportComplete: () => recoveredBoot.resolve(),
  });
  recoveringManager.start();
  await recoveredBoot.promise;
  await recoveringManager.stop();

  return {
    importedIds: importedIds.filter((id) => id.startsWith("batch-")),
    cursorKeysAfterFailure,
  };
}

test("ISS-5161: a parse rejection leaves the persisted cursor intact and the next pass still fast-forwards", {
  timeout: TEST_CASE_TIMEOUT_MS,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "iss-5161-batch-resume-throw-"));
  const medium = await openCursorMedium();
  try {
    const run = await runQuitParseFailureRelaunch(dir, medium);

    assert.deepEqual(
      run.cursorKeysAfterFailure,
      [`${OPENCODE} ${join(dir, "opencode.db")}`],
      "a source left for retry must keep its cursor"
    );
    assert.equal(
      new Set(run.importedIds).size,
      BATCH_SESSION_COUNT,
      "every session in the store must still end up imported"
    );
    assert.equal(
      run.importedIds.length,
      BATCH_SESSION_COUNT + 1,
      `the pass after a parse rejection may replay only the session in flight at the quit: ${run.importedIds.length} writes for ${BATCH_SESSION_COUNT} sessions`
    );
  } finally {
    await medium.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ISS-5161: an incomplete session is not checkpointed, so the retry survives a restart", {
  timeout: TEST_CASE_TIMEOUT_MS,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "iss-5161-incomplete-checkpoint-"));
  const medium = await openCursorMedium();
  const store = join(dir, "opencode.db");
  writeFileSync(store, "{}\n");
  const incompleteSessionId = "batch-3";

  const buildCollector = (): HarnessCollector => {
    const base = fakeCollector(OPENCODE, {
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
    return {
      ...base,
      sourceFingerprint: () => FINGERPRINT_BEFORE_QUIT,
      markSourceImported: () => true,
    };
  };

  try {
    const firstProcessIds: string[] = [];
    const quit = deferred();
    let firstManager: CollectorManager | null = null;
    let firstStopped: Promise<void> = Promise.resolve();
    firstManager = new CollectorManager({
      importer: {
        importSession: (session) => {
          firstProcessIds.push(session.sessionId);
          if (firstProcessIds.length === IMPORTS_BEFORE_QUIT) {
            firstStopped = firstManager?.stop() ?? Promise.resolve();
            quit.resolve();
          }
          return {
            skipped: false,
            reactivated: false,
            incomplete: session.sessionId === incompleteSessionId,
          };
        },
      },
      stateDir: dir,
      batchResumeCursorStore: medium.store,
      emit: () => {},
      getCollectionMode: () => "watcher",
      cooperativeDelay: noopCooperativeDelay,
      catchupPollMs: null,
      log: () => {},
      watchDirectory: () => fakeFsWatcher(),
      collectors: [buildCollector()],
    });
    firstManager.start();
    await quit.promise;
    await firstStopped;

    assert.ok(
      firstProcessIds.includes(incompleteSessionId),
      "the first process must actually reach the incomplete session"
    );

    const secondProcessIds: string[] = [];
    const bootComplete = deferred();
    const secondManager = new CollectorManager({
      importer: {
        importSession: (session) => {
          secondProcessIds.push(session.sessionId);
          return { skipped: false, reactivated: false };
        },
      },
      stateDir: dir,
      batchResumeCursorStore: medium.store,
      emit: () => {},
      getCollectionMode: () => "watcher",
      cooperativeDelay: noopCooperativeDelay,
      catchupPollMs: null,
      log: () => {},
      onBootImportComplete: () => bootComplete.resolve(),
      watchDirectory: () => fakeFsWatcher(),
      collectors: [buildCollector()],
    });
    secondManager.start();
    await bootComplete.promise;
    await secondManager.stop();

    assert.ok(
      secondProcessIds.includes(incompleteSessionId),
      `the incomplete session must be retried by the next process, not skipped by the cursor: ${JSON.stringify(secondProcessIds)}`
    );
    assert.equal(
      secondProcessIds.includes("batch-0"),
      false,
      "a fully-committed session from the first process must still be skipped"
    );
    assert.equal(
      new Set([...firstProcessIds, ...secondProcessIds]).size,
      BATCH_SESSION_COUNT,
      "every session in the store must still end up imported"
    );
  } finally {
    await medium.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

async function runQuitAndRelaunchWithSink(
  dir: string,
  sinkAfterQuit: (writtenBeforeQuit: readonly string[]) => Set<string>,
  medium: CursorMedium
): Promise<{ firstProcessIds: string[]; secondProcessIds: string[] }> {
  const store = join(dir, "opencode.db");
  writeFileSync(store, "{}\n");

  const buildCollector = (): HarnessCollector => {
    const base = fakeCollector(OPENCODE, {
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
    return {
      ...base,
      sourceFingerprint: () => FINGERPRINT_BEFORE_QUIT,
      markSourceImported: () => true,
    };
  };

  const firstProcessIds: string[] = [];
  const quit = deferred();
  let firstManager: CollectorManager | null = null;
  let firstStopped: Promise<void> = Promise.resolve();
  firstManager = new CollectorManager({
    importer: {
      importSession: (session) => {
        firstProcessIds.push(session.sessionId);
        if (firstProcessIds.length === IMPORTS_BEFORE_QUIT) {
          firstStopped = firstManager?.stop() ?? Promise.resolve();
          quit.resolve();
        }
        return { skipped: false, reactivated: false };
      },
    },
    stateDir: dir,
    batchResumeCursorStore: medium.store,
    emit: () => {},
    getCollectionMode: () => "watcher",
    cooperativeDelay: noopCooperativeDelay,
    catchupPollMs: null,
    log: () => {},
    listExistingSessionIds: () => Promise.resolve(new Set<string>()),
    watchDirectory: () => fakeFsWatcher(),
    collectors: [buildCollector()],
  });
  firstManager.start();
  await quit.promise;
  await firstStopped;

  const sink = sinkAfterQuit(firstProcessIds);
  const secondProcessIds: string[] = [];
  const bootComplete = deferred();
  const secondManager = new CollectorManager({
    importer: {
      importSession: (session) => {
        secondProcessIds.push(session.sessionId);
        return { skipped: false, reactivated: false };
      },
    },
    stateDir: dir,
    batchResumeCursorStore: medium.store,
    emit: () => {},
    getCollectionMode: () => "watcher",
    cooperativeDelay: noopCooperativeDelay,
    catchupPollMs: null,
    log: () => {},
    onBootImportComplete: () => bootComplete.resolve(),
    listExistingSessionIds: () => Promise.resolve(sink),
    watchDirectory: () => fakeFsWatcher(),
    collectors: [buildCollector()],
  });
  secondManager.start();
  await bootComplete.promise;
  await secondManager.stop();

  return { firstProcessIds, secondProcessIds };
}

test("ISS-5161: a rebuilt sink is replayed, an intact one is still fast-forwarded", {
  timeout: TEST_CASE_TIMEOUT_MS,
}, async () => {
  const intactDir = mkdtempSync(join(tmpdir(), "iss-5161-sink-intact-"));
  const rebuiltDir = mkdtempSync(join(tmpdir(), "iss-5161-sink-rebuilt-"));
  const intactMedium = await openCursorMedium();
  const rebuiltMedium = await openCursorMedium();
  try {
    const intact = await runQuitAndRelaunchWithSink(
      intactDir,
      (written) => new Set(written),
      intactMedium
    );
    assert.equal(
      intact.secondProcessIds.includes("batch-0"),
      false,
      "an intact sink must still fast-forward past the first process's prefix"
    );
    assert.equal(
      new Set([...intact.firstProcessIds, ...intact.secondProcessIds]).size,
      BATCH_SESSION_COUNT,
      "every session must still end up imported when the sink is intact"
    );

    const rebuilt = await runQuitAndRelaunchWithSink(
      rebuiltDir,
      () => new Set<string>(),
      rebuiltMedium
    );
    assert.equal(
      rebuilt.secondProcessIds.includes("batch-0"),
      true,
      `a rebuilt sink must be replayed, not fast-forwarded past: ${JSON.stringify(rebuilt.secondProcessIds)}`
    );
    assert.equal(
      new Set(rebuilt.secondProcessIds).size,
      BATCH_SESSION_COUNT,
      "a rebuilt sink must be refilled with the WHOLE store, not just the tail"
    );
  } finally {
    await intactMedium.close();
    await rebuiltMedium.close();
    rmSync(intactDir, { recursive: true, force: true });
    rmSync(rebuiltDir, { recursive: true, force: true });
  }
});

type PersistedCursorEntry = { fingerprint: string; sessionIds: string[] };

function makeCursorDbHostChild(prisma: DesktopPrisma) {
  let messageListener: DbHostChildMessageListener | undefined;
  const reply = (message: unknown): void => {
    queueMicrotask(() => messageListener?.(message));
  };
  const child = {
    stderr: null,
    on(...args: DbHostChildListenerArgs): unknown {
      if (args[0] === "message") {
        messageListener = args[1];
      }
      return child;
    },
    postMessage(message: DbHostRequest): void {
      if (message.kind === DbHostRequestKind.Init) {
        reply({ kind: DbHostResponseKind.Ready, id: message.id });
        return;
      }
      if (message.kind === DbHostRequestKind.Close) {
        reply({ kind: DbHostResponseKind.Result, id: message.id, ok: true });
        return;
      }
      if (message.kind !== DbHostRequestKind.Invoke) {
        return;
      }
      const { id, op, args } = message;
      runIngestBatchResumeCursorStoreOp(
        prisma,
        op.slice(DB_HOST_STORE_OP_PREFIX.length),
        args
      ).then(
        (value) =>
          reply({ kind: DbHostResponseKind.Result, id, ok: true, value }),
        (error: unknown) =>
          reply({
            kind: DbHostResponseKind.Result,
            id,
            ok: false,
            error: { message: String(error) },
          })
      );
    },
    kill(): void {},
  };
  return child;
}

async function openClosingDbHostCursorMedium(): Promise<{
  store: BatchResumeCursorStore;
  beginClosing: () => void;
  cursors: () => Promise<Record<string, PersistedCursorEntry> | null>;
  close: () => Promise<void>;
}> {
  const { db, prisma, close } = await openTestPrisma();
  const client = new DbHostClient({
    onEmit: () => {},
    onLog: () => {},
    fork: () => makeCursorDbHostChild(prisma),
  });
  await client.start({ dataDir: join(tmpdir(), "iss-9839-db-host") });
  const rawStoreOp = (name: string, args: unknown[] = []): Promise<unknown> =>
    client.invoke(`${DB_HOST_STORE_OP_PREFIX}${name}`, args);
  return {
    store: createIngestBatchResumeCursorStore({
      prisma,
      invokeStoreOp: rawStoreOp,
    }),
    beginClosing: () => client.beginClosing(),
    cursors: async () => {
      const rows = await db.query<{ cursors: string }>(
        'SELECT "cursors" FROM "ingest_batch_resume_cursor"'
      );
      const cursors = rows.rows.at(0)?.cursors;
      return cursors === undefined
        ? null
        : (JSON.parse(cursors) as Record<string, PersistedCursorEntry>);
    },
    close: async () => {
      await client.close();
      await close();
    },
  };
}

async function runQuitInsideShutdownWindow(
  dir: string,
  medium: Awaited<ReturnType<typeof openClosingDbHostCursorMedium>>
): Promise<{
  importedIds: string[];
  persisted: Record<string, PersistedCursorEntry> | null;
  logs: string[];
}> {
  const store = join(dir, "opencode.db");
  writeFileSync(store, "{}\n");
  const importedIds: string[] = [];
  const logs: string[] = [];
  const base = fakeCollector(OPENCODE, {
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
  const quit = deferred();
  let manager: CollectorManager | null = null;
  let stopped: Promise<void> = Promise.resolve();
  manager = new CollectorManager({
    importer: {
      importSession: (session) => {
        importedIds.push(session.sessionId);
        if (importedIds.length === IMPORTS_BEFORE_QUIT) {
          medium.beginClosing();
          stopped = manager?.stop() ?? Promise.resolve();
          quit.resolve();
        }
        return { skipped: false, reactivated: false };
      },
    },
    stateDir: dir,
    batchResumeCursorStore: medium.store,
    emit: () => {},
    getCollectionMode: () => "watcher",
    cooperativeDelay: noopCooperativeDelay,
    catchupPollMs: null,
    log: (message) => {
      logs.push(message);
    },
    watchDirectory: () => fakeFsWatcher(),
    collectors: [
      {
        ...base,
        sourceFingerprint: () => FINGERPRINT_BEFORE_QUIT,
        markSourceImported: () => true,
      },
    ],
  });
  manager.start();
  await quit.promise;
  await stopped;
  return { importedIds, persisted: await medium.cursors(), logs };
}

test("ISS-9839: the terminal flush lands even though the quit opened the db-host shutdown window first", {
  timeout: TEST_CASE_TIMEOUT_MS,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "iss-9839-shutdown-window-"));
  const medium = await openClosingDbHostCursorMedium();
  try {
    const run = await runQuitInsideShutdownWindow(dir, medium);

    const entries = Object.values(run.persisted ?? {});
    assert.deepEqual(
      {
        persistedSources: entries.length,
        flushFailures: run.logs.filter((line) => line.includes("flush failed")),
      },
      { persistedSources: 1, flushFailures: [] },
      `the quit must persist the in-flight source's cursor and report no flush failure: ${JSON.stringify(run.persisted)}`
    );
    const recorded = entries[0]?.sessionIds ?? [];
    assert.ok(
      recorded.length > 0,
      "the persisted cursor must name the sessions the quit was interrupting"
    );
    assert.deepEqual(
      recorded.filter((id) => !run.importedIds.includes(id)),
      [],
      "the cursor must not name a session that was never imported"
    );
  } finally {
    await medium.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
