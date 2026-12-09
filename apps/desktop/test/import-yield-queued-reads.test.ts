import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MessageChannel } from "node:worker_threads";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSessionAttributionResolverCache } from "../src/main/agent-sync/agent-session-attribution.js";
import { DATA_REVISION_IMPORT_PENDING } from "../src/main/collectors/engine/data-revision.js";
import { effectiveDataRevision } from "../src/main/collectors/engine/effective-data-revision.js";
import type { NormalizedSession } from "../src/main/collectors/types.js";
import type {
  Importer,
  ImportResult,
} from "../src/main/dashboard/agent-dashboard-db-types.js";
import { readLocalBranchLinkRows } from "../src/main/database/branch-reads.js";
import {
  markStoreReadCancelled,
  runStoreReadUnderCancellation,
} from "../src/main/database/db-host/store-read-cancellation.js";
import { isImportFailureLogLine } from "../src/main/database/import-log-messages.js";
import { createSqliteTokenUsageStore } from "../src/main/database/read-stores.js";
import type { SqliteAgentDatabase } from "../src/main/database/sqlite.js";
import {
  createSqliteImporter,
  importSessionWithTx,
} from "../src/main/database/write-core.js";
import {
  WriteQueueTaskPhase,
  type WriteQueueTaskToken,
} from "../src/main/database/write-queue.js";
import { effectiveParsePolicy } from "../src/main/parse-policy/effective-parse-policy.js";
import type { BillingMode } from "../src/shared/billing-mode.js";
import { READ_CANCELLED_ERROR_NAME } from "../src/shared/read-cancellation-contract.js";
import {
  assertNoSwallowedImportFailures,
  openTestDb,
} from "./agent-db-test-utils.js";
import {
  LARGE_SESSION_EVENT_CATEGORIES,
  makeLargeNormalizedSession,
} from "./support/large-normalized-session.js";

const HARNESS = "claude";
const NOW = "2026-06-07T12:00:00.000Z";
const detectTestBillingMode = (): BillingMode => "unknown";
const PER_CATEGORY = 300;
const IMPORT_TASK_COUNT = 12;
const CANCELLABLE_READ_ID_COUNT = 201;

type PhaseRecord = {
  token: WriteQueueTaskToken;
  phase: WriteQueueTaskPhase;
  taskSeq: number;
};

type PhaseListener = (record: PhaseRecord) => void;

type TestHarness = {
  db: SqliteAgentDatabase;
  phases: PhaseRecord[];
  listeners: Set<PhaseListener>;
  controlImportFailures: string[];
  settledCount(token: string): number;
  lastPhase(token: string): WriteQueueTaskPhase | undefined;
};

type ImportRun = {
  settled: Promise<ImportResult>;
  isDone: () => boolean;
  token: string;
};

type ReadObservation<T> = {
  value: T;
  settledAtPost: number;
  settledAtSettle: number;
  lastImportPhaseAtSettle: WriteQueueTaskPhase | undefined;
  importDoneAtSettle: boolean;
  othersDoneAtSettle: boolean[];
};

function createStoreThreadPort() {
  const { port1, port2 } = new MessageChannel();
  const pending = new Map<number, () => void>();
  let nextId = 0;
  port2.on("message", (message: { id: number }) => {
    const start = pending.get(message.id);
    pending.delete(message.id);
    start?.();
  });
  port2.unref();
  return {
    post<T>(run: () => Promise<T>): Promise<T> {
      const id = nextId;
      nextId += 1;
      return new Promise<T>((resolve, reject) => {
        pending.set(id, () => {
          run().then(resolve, reject);
        });
        port1.postMessage({ id });
      });
    },
    close(): void {
      port1.close();
      port2.close();
    },
  };
}

let dir: string;
let harness: TestHarness;
let port: ReturnType<typeof createStoreThreadPort>;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "import-yield-queued-reads-"));
  const phases: PhaseRecord[] = [];
  const listeners = new Set<PhaseListener>();
  const db = await openTestDb(dir, {
    now: () => NOW,
    onWriteTaskPhase: (token, phase, taskSeq) => {
      const record = { token, phase, taskSeq };
      phases.push(record);
      for (const listener of listeners) {
        listener(record);
      }
    },
  });
  harness = {
    db,
    phases,
    listeners,
    controlImportFailures: [],
    settledCount: (token) =>
      phases.filter(
        (record) =>
          record.token === token && record.phase === WriteQueueTaskPhase.Settled
      ).length,
    lastPhase: (token) =>
      phases.filter((record) => record.token === token).at(-1)?.phase,
  };
  port = createStoreThreadPort();
});

afterEach(async () => {
  port.close();
  try {
    assertNoSwallowedImportFailures(harness.controlImportFailures);
  } finally {
    await harness.db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

function productionImporter(): Importer {
  return harness.db.importer;
}

function yieldlessImporter(): Importer {
  const { prisma } = harness.db;
  return createSqliteImporter(prisma, createSqliteTokenUsageStore(prisma), {
    detectBillingMode: detectTestBillingMode,
    now: () => NOW,
    log: (message) => {
      if (isImportFailureLogLine(message)) {
        harness.controlImportFailures.push(message);
      }
    },
    yieldBetweenGroups: () => Promise.resolve(),
  });
}

function startImport(
  importer: Importer,
  session: NormalizedSession
): ImportRun {
  let done = false;
  const settled = Promise.resolve(
    importer.importSession(session, HARNESS)
  ).finally(() => {
    done = true;
  });
  return { settled, isDone: () => done, token: session.sessionId };
}

function startImportOnPort(
  importer: Importer,
  session: NormalizedSession
): ImportRun {
  let started: ImportRun | undefined;
  const settled = port.post(() => {
    started = startImport(importer, session);
    return started.settled;
  });
  return {
    settled,
    isDone: () => started?.isDone() ?? false,
    token: session.sessionId,
  };
}

function observeRead<T>(
  imported: ImportRun,
  run: () => Promise<T>,
  others: ImportRun[] = []
): Promise<ReadObservation<T>> {
  const settledAtPost = harness.settledCount(imported.token);
  return port.post(run).then((value) => ({
    value,
    settledAtPost,
    settledAtSettle: harness.settledCount(imported.token),
    lastImportPhaseAtSettle: harness.lastPhase(imported.token),
    importDoneAtSettle: imported.isDone(),
    othersDoneAtSettle: others.map((other) => other.isDone()),
  }));
}

function postAtDispatch<T>(
  token: string,
  ordinal: number,
  post: () => Promise<ReadObservation<T>>
): Promise<ReadObservation<T>> {
  return new Promise((resolve, reject) => {
    let dispatched = 0;
    const listener: PhaseListener = (record) => {
      if (
        record.token !== token ||
        record.phase !== WriteQueueTaskPhase.Dispatched
      ) {
        return;
      }
      dispatched += 1;
      if (dispatched === ordinal) {
        harness.listeners.delete(listener);
        post().then(resolve, reject);
      }
    };
    harness.listeners.add(listener);
  });
}

async function loadSessions(ids: string[]) {
  return await harness.db.syncSource.loadSyncedSessions(
    ids,
    createSessionAttributionResolverCache()
  );
}

function branchLinks() {
  return readLocalBranchLinkRows(harness.db.prisma);
}

async function countRows(table: string, sessionId: string): Promise<number> {
  const rows = await harness.db.prisma.client.$queryRawUnsafe<
    { cnt: number | bigint }[]
  >(`SELECT COUNT(*) AS cnt FROM ${table} WHERE session_id = $1`, sessionId);
  return Number(rows[0]?.cnt ?? 0);
}

const FULLY_IMPORTED = {
  events: PER_CATEGORY * LARGE_SESSION_EVENT_CATEGORIES,
  tokenEvents: PER_CATEGORY,
  settled: IMPORT_TASK_COUNT,
  gateSettledFirst: true,
};

async function importEvidence(
  session: NormalizedSession
): Promise<typeof FULLY_IMPORTED> {
  const importPhases = harness.phases.filter(
    (record) => record.token === session.sessionId
  );
  const firstSettled = importPhases.find(
    (record) => record.phase === WriteQueueTaskPhase.Settled
  );
  return {
    events: await countRows("events", session.sessionId),
    tokenEvents: await countRows("token_events", session.sessionId),
    settled: harness.settledCount(session.sessionId),
    gateSettledFirst:
      firstSettled !== undefined &&
      firstSettled.taskSeq === importPhases[0]?.taskSeq,
  };
}

describe("queued reads interleave between import groups (ISS-10401)", () => {
  it("serves readLocalBranchLinkRows within one group and loadSyncedSessions before the import finishes", async () => {
    const session = makeLargeNormalizedSession(PER_CATEGORY, "after-single");
    const imported = startImport(productionImporter(), session);
    const [sessions, links] = await Promise.all([
      observeRead(imported, () => loadSessions([session.sessionId])),
      observeRead(imported, branchLinks),
    ]);
    const result = await imported.settled;

    expect(result.failed).toBeUndefined();
    expect(result.incomplete).toBeUndefined();
    for (const observation of [sessions, links]) {
      expect(observation.importDoneAtSettle).toBe(false);
      expect(observation.settledAtSettle).toBeLessThan(IMPORT_TASK_COUNT);
    }
    expect(links.settledAtSettle - links.settledAtPost).toBeLessThanOrEqual(1);
    expect([undefined, WriteQueueTaskPhase.Settled]).toContain(
      links.lastImportPhaseAtSettle
    );
    expect([[], [DATA_REVISION_IMPORT_PENDING]]).toContainEqual(
      sessions.value.map((row) => row.dataRevision)
    );
    expect(await importEvidence(session)).toEqual(FULLY_IMPORTED);
  });

  it("serves a read posted mid-import at the next gap, before the following group is queued", async () => {
    const session = makeLargeNormalizedSession(PER_CATEGORY, "after-midway");
    const imported = startImport(productionImporter(), session);
    const links = await postAtDispatch(session.sessionId, 2, () =>
      observeRead(imported, branchLinks)
    );
    await imported.settled;

    expect(links.importDoneAtSettle).toBe(false);
    expect(links.settledAtSettle - links.settledAtPost).toBe(1);
    expect(links.lastImportPhaseAtSettle).toBe(WriteQueueTaskPhase.Settled);
    expect(await importEvidence(session)).toEqual(FULLY_IMPORTED);
  });

  it("control (yields collapsed): both reads wait out the whole session", async () => {
    const session = makeLargeNormalizedSession(PER_CATEGORY, "before-single");
    const imported = startImport(yieldlessImporter(), session);
    const [sessions, links] = await Promise.all([
      observeRead(imported, () => loadSessions([session.sessionId])),
      observeRead(imported, branchLinks),
    ]);
    const result = await imported.settled;

    expect(result.failed).toBeUndefined();
    expect(result.incomplete).toBeUndefined();
    for (const observation of [sessions, links]) {
      expect(observation.importDoneAtSettle).toBe(true);
      expect(observation.settledAtSettle).toBe(IMPORT_TASK_COUNT);
    }
    expect(sessions.value.map((row) => row.dataRevision)).toEqual([
      effectiveDataRevision(),
    ]);
    expect(await importEvidence(session)).toEqual(FULLY_IMPORTED);
  });

  it("serves a read posted behind two concurrently in-flight imports before either finishes", async () => {
    const a = makeLargeNormalizedSession(PER_CATEGORY, "after-concurrent-a");
    const b = makeLargeNormalizedSession(PER_CATEGORY, "after-concurrent-b");
    const importA = startImport(productionImporter(), a);
    const importB = startImport(productionImporter(), b);
    const links = await observeRead(importA, branchLinks, [importB]);
    await Promise.all([importA.settled, importB.settled]);

    expect(links.importDoneAtSettle).toBe(false);
    expect(links.othersDoneAtSettle).toEqual([false]);
    expect(await importEvidence(a)).toEqual(FULLY_IMPORTED);
    expect(await importEvidence(b)).toEqual(FULLY_IMPORTED);
  });

  it("control (yields collapsed): a read behind two in-flight imports waits out both", async () => {
    const a = makeLargeNormalizedSession(PER_CATEGORY, "before-concurrent-a");
    const b = makeLargeNormalizedSession(PER_CATEGORY, "before-concurrent-b");
    const importer = yieldlessImporter();
    const importA = startImport(importer, a);
    const importB = startImport(importer, b);
    const links = await observeRead(importA, branchLinks, [importB]);
    const results = await Promise.all([importA.settled, importB.settled]);

    for (const result of results) {
      expect(result.failed).toBeUndefined();
      expect(result.incomplete).toBeUndefined();
    }
    expect(links.importDoneAtSettle).toBe(true);
    expect(links.othersDoneAtSettle).toEqual([true]);
    expect(await importEvidence(a)).toEqual(FULLY_IMPORTED);
    expect(await importEvidence(b)).toEqual(FULLY_IMPORTED);
  });

  it("a read posted during one import's group waits for that group only, not for a sibling import's group too (ISS-10911)", async () => {
    const a = makeLargeNormalizedSession(PER_CATEGORY, "turns-a");
    const b = makeLargeNormalizedSession(PER_CATEGORY, "turns-b");
    const importer = productionImporter();
    const importA = startImport(importer, a);
    const importB = startImport(importer, b);
    let bSettledAtPost = 0;
    let bSettledAtSettle = 0;
    const links = await postAtDispatch(a.sessionId, 2, () => {
      bSettledAtPost = harness.settledCount(b.sessionId);
      return observeRead(importA, branchLinks, [importB]).then(
        (observation) => {
          bSettledAtSettle = harness.settledCount(b.sessionId);
          return observation;
        }
      );
    });
    await Promise.all([importA.settled, importB.settled]);

    expect(links.othersDoneAtSettle).toEqual([false]);
    expect(links.settledAtSettle - links.settledAtPost).toBe(1);
    expect(bSettledAtSettle - bSettledAtPost).toBe(0);
    expect(await importEvidence(a)).toEqual(FULLY_IMPORTED);
    expect(await importEvidence(b)).toEqual(FULLY_IMPORTED);
  });

  it("serves a read queued behind the NEXT import's Execute before that import finishes", async () => {
    const a = makeLargeNormalizedSession(PER_CATEGORY, "after-port-a");
    const b = makeLargeNormalizedSession(PER_CATEGORY, "after-port-b");
    const importer = productionImporter();
    const importA = startImport(importer, a);
    const importB = startImportOnPort(importer, b);
    const links = await observeRead(importA, branchLinks, [importB]);
    await Promise.all([importA.settled, importB.settled]);

    expect(links.othersDoneAtSettle).toEqual([false]);
    expect(await importEvidence(a)).toEqual(FULLY_IMPORTED);
    expect(await importEvidence(b)).toEqual(FULLY_IMPORTED);
  });

  it("control (yields collapsed): a read queued behind the next import's Execute waits out that import too", async () => {
    const a = makeLargeNormalizedSession(PER_CATEGORY, "before-port-a");
    const b = makeLargeNormalizedSession(PER_CATEGORY, "before-port-b");
    const importer = yieldlessImporter();
    const importA = startImport(importer, a);
    const importB = startImportOnPort(importer, b);
    const links = await observeRead(importA, branchLinks, [importB]);
    const results = await Promise.all([importA.settled, importB.settled]);

    for (const result of results) {
      expect(result.failed).toBeUndefined();
      expect(result.incomplete).toBeUndefined();
    }
    expect(links.importDoneAtSettle).toBe(true);
    expect(links.othersDoneAtSettle).toEqual([true]);
    expect(await importEvidence(a)).toEqual(FULLY_IMPORTED);
    expect(await importEvidence(b)).toEqual(FULLY_IMPORTED);
  });

  it("a cancelled read's checkpoint never reaches the import, which runs with no cancellation scope", async () => {
    const session = makeLargeNormalizedSession(PER_CATEGORY, "cancel-inert");
    const token = "read-cancelled-mid-import";
    const ids = [
      session.sessionId,
      ...Array.from(
        { length: CANCELLABLE_READ_ID_COUNT - 1 },
        (_, index) => `absent-${index}`
      ),
    ];
    const imported = startImport(productionImporter(), session);
    const read = port.post(() => {
      const running = runStoreReadUnderCancellation(token, () =>
        loadSessions(ids)
      );
      markStoreReadCancelled(token);
      return running;
    });
    await expect(read).rejects.toMatchObject({
      name: READ_CANCELLED_ERROR_NAME,
    });
    const result = await imported.settled;

    expect(result.failed).toBeUndefined();
    expect(result.incomplete).toBeUndefined();
    expect(await importEvidence(session)).toEqual(FULLY_IMPORTED);
  });

  it("an import dispatched under a cancelled read token still completes: its yields exit the scope", async () => {
    const session = makeLargeNormalizedSession(
      PER_CATEGORY,
      "cancel-scoped-import"
    );
    const token = "import-under-cancelled-token";
    markStoreReadCancelled(token);
    const result = await port.post(() =>
      runStoreReadUnderCancellation(token, () =>
        Promise.resolve(productionImporter().importSession(session, HARNESS))
      )
    );

    expect(result.failed).toBeUndefined();
    expect(result.incomplete).toBeUndefined();
    expect(await importEvidence(session)).toEqual(FULLY_IMPORTED);
  });

  it("the atomic rebuild path takes no loop turn", async () => {
    const session = makeLargeNormalizedSession(PER_CATEGORY, "rebuild-atomic");
    const { prisma } = harness.db;
    let rebuilt = false;
    const rebuild = prisma
      .write((client) =>
        client.$transaction((tx) =>
          importSessionWithTx(
            tx,
            createSqliteTokenUsageStore(prisma),
            {
              detectBillingMode: detectTestBillingMode,
              log: () => {},
            },
            session,
            HARNESS,
            NOW,
            effectiveParsePolicy()
          )
        )
      )
      .finally(() => {
        rebuilt = true;
      });
    const probeSawRebuildDone = await port.post(() => Promise.resolve(rebuilt));
    await rebuild;

    expect(probeSawRebuildDone).toBe(true);
    expect(await countRows("events", session.sessionId)).toBe(
      PER_CATEGORY * LARGE_SESSION_EVENT_CATEGORIES
    );
  });

  it("a read served after the gate sees the row at the import-pending sentinel, and the real revision after the seal", async () => {
    const session = makeLargeNormalizedSession(PER_CATEGORY, "pending-visible");
    const imported = startImport(productionImporter(), session);
    const midway = await postAtDispatch(session.sessionId, 1, () =>
      observeRead(imported, () => loadSessions([session.sessionId]))
    );
    await imported.settled;
    const afterSeal = await loadSessions([session.sessionId]);

    expect(midway.importDoneAtSettle).toBe(false);
    expect(midway.settledAtSettle).toBeLessThan(IMPORT_TASK_COUNT);
    expect(midway.value.map((row) => row.dataRevision)).toEqual([
      DATA_REVISION_IMPORT_PENDING,
    ]);
    expect(afterSeal.map((row) => row.dataRevision)).toEqual([
      effectiveDataRevision(),
    ]);
    expect(await importEvidence(session)).toEqual(FULLY_IMPORTED);
  });
});
