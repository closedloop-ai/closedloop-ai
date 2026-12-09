import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { feedIncrementalCursorRows } from "../src/main/agent-sync/incremental-cursor-feed.js";
import { DATA_REVISION_IMPORT_PENDING } from "../src/main/collectors/engine/data-revision.js";
import { effectiveDataRevision } from "../src/main/collectors/engine/effective-data-revision.js";
import type { NormalizedSession } from "../src/main/collectors/types.js";
import { Harness } from "../src/main/collectors/types.js";
import type { SqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { openTestDb } from "./agent-db-test-utils.js";
import { makePopulatedSession } from "./normalized-session-test-utils.js";

const PARKED_ID = "iss9269-parked-at-sentinel";
const SIBLING_ID = "iss9269-healthy-sibling";

const LIVE_FILE_MTIME_MS = Date.parse("2026-06-07T11:59:00.000Z");
const PARKED_IMPORT_AT = "2026-06-07T12:00:00.000Z";
const SIBLING_IMPORT_AT = "2026-06-07T12:05:00.000Z";
const REPAIR_AT = "2026-06-07T12:06:00.000Z";
const COLD_WATERMARK = "2026-06-07T11:00:00.000Z";

type Db = SqliteAgentDatabase;

type LaneCursor = {
  watermark: string;
  observedTopIds: Set<string>;
  incrementalQueue: string[];
  incrementalQueuedIds: Set<string>;
  backfillQueuedIds: Set<string>;
  queuedUpdatedAtById: Map<string, string>;
};

function coldCursor(): LaneCursor {
  return {
    watermark: COLD_WATERMARK,
    observedTopIds: new Set<string>(),
    incrementalQueue: [],
    incrementalQueuedIds: new Set<string>(),
    backfillQueuedIds: new Set<string>(),
    queuedUpdatedAtById: new Map<string, string>(),
  };
}

async function runIncrementalPass(
  db: Db,
  cursor: LaneCursor
): Promise<string[]> {
  const rows = await db.syncSource.listUpdatedSessionCursorRows(
    cursor.watermark,
    [...cursor.observedTopIds]
  );
  const advance = feedIncrementalCursorRows(
    {
      incrementalQueue: cursor.incrementalQueue,
      incrementalQueuedIds: cursor.incrementalQueuedIds,
      backfillQueuedIds: cursor.backfillQueuedIds,
      queuedUpdatedAtById: cursor.queuedUpdatedAtById,
    },
    rows,
    cursor.watermark,
    cursor.observedTopIds
  );
  cursor.watermark = advance.nextTopUpdatedAt;
  cursor.observedTopIds = advance.nextTopIds;
  return advance.newlyQueued;
}

function liveSession(
  sessionId: string,
  overrides: Partial<NormalizedSession> = {}
): NormalizedSession {
  return makePopulatedSession({
    sessionId,
    fileModifiedAt: LIVE_FILE_MTIME_MS,
    ...overrides,
  });
}

async function updatedAtOf(db: Db, sessionId: string): Promise<string> {
  const rows = await db.syncSource.listAllSessionCursorRows();
  return (
    rows.find((row) => row.id === sessionId)?.updated_at ??
    `<absent: ${sessionId}>`
  );
}

async function dataRevisionOf(db: Db, sessionId: string): Promise<number> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    Array<{ data_revision: number }>
  >("SELECT data_revision FROM sessions WHERE id = $1", sessionId);
  const raw = rows[0]?.data_revision;
  return raw == null ? Number.NaN : Number(raw);
}

async function parkAtSentinel(db: Db, sessionId: string): Promise<void> {
  await db.prisma.write((client) =>
    client.$executeRawUnsafe(
      "UPDATE sessions SET data_revision = $1 WHERE id = $2",
      DATA_REVISION_IMPORT_PENDING,
      sessionId
    )
  );
}

async function withDb(
  run: (db: Db, setClock: (at: string) => void) => Promise<void>
): Promise<void> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss9269-"));
  let clock = PARKED_IMPORT_AT;
  const db = await openTestDb(dir, { now: () => clock });
  try {
    await run(db, (at: string) => {
      clock = at;
    });
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}

type SeededFacts = {
  parkedImportSkipped: boolean;
  siblingImportSkipped: boolean;
  parkedDataRevision: number;
  parkedUpdatedAt: string;
  siblingUpdatedAt: string;
};

const EXPECTED_SEED: SeededFacts = {
  parkedImportSkipped: false,
  siblingImportSkipped: false,
  parkedDataRevision: DATA_REVISION_IMPORT_PENDING,
  parkedUpdatedAt: PARKED_IMPORT_AT,
  siblingUpdatedAt: SIBLING_IMPORT_AT,
};

async function seedParkedRowAndLaterSibling(
  db: Db,
  setClock: (at: string) => void
): Promise<SeededFacts> {
  setClock(PARKED_IMPORT_AT);
  const parked = await db.importer.importSession(
    liveSession(PARKED_ID),
    Harness.Claude
  );
  await parkAtSentinel(db, PARKED_ID);

  setClock(SIBLING_IMPORT_AT);
  const sibling = await db.importer.importSession(
    liveSession(SIBLING_ID),
    Harness.Claude
  );

  return {
    parkedImportSkipped: parked.skipped,
    siblingImportSkipped: sibling.skipped,
    parkedDataRevision: await dataRevisionOf(db, PARKED_ID),
    parkedUpdatedAt: await updatedAtOf(db, PARKED_ID),
    siblingUpdatedAt: await updatedAtOf(db, SIBLING_ID),
  };
}

test("ISS-9269 GUARD: a sentinel-parked session co-scanned with a later sibling must still be queued — excluding DATA_REVISION_IMPORT_PENDING from the cursor scan strands it permanently", async () => {
  await withDb(async (db, setClock) => {
    assert.deepEqual(
      await seedParkedRowAndLaterSibling(db, setClock),
      EXPECTED_SEED,
      "precondition: both imports wrote, and the parked row really is at the import sentinel with the sibling's stamp ahead of it"
    );
    assert.ok(
      EXPECTED_SEED.siblingUpdatedAt > EXPECTED_SEED.parkedUpdatedAt,
      "precondition: the sibling is STRICTLY LATER — it is what carries the watermark past the parked row"
    );

    const cursor = coldCursor();
    const everQueued = new Set<string>();

    const firstPass = await runIncrementalPass(db, cursor);
    for (const id of firstPass) {
      everQueued.add(id);
    }
    assert.ok(
      firstPass.includes(SIBLING_ID),
      "precondition: the healthy sibling WAS co-scanned in the same pass — without it this case cannot observe the stranding at all"
    );
    assert.equal(
      cursor.watermark,
      SIBLING_IMPORT_AT,
      "the sibling carried the watermark to its own stamp"
    );
    assert.ok(
      cursor.watermark > PARKED_IMPORT_AT,
      "the watermark is now STRICTLY PAST the parked row — a row not admitted in this pass can never be offered by a later scan"
    );

    setClock(REPAIR_AT);
    const reseal = await db.importer.importSession(
      liveSession(PARKED_ID),
      Harness.Claude
    );
    assert.equal(
      reseal.skipped,
      true,
      "the reseal is a byte-identical re-import — it writes no content at all"
    );
    assert.equal(
      await dataRevisionOf(db, PARKED_ID),
      effectiveDataRevision(),
      "the reseal DID promote the row off the sentinel, so the data-revision rebuild will never revisit it"
    );
    assert.equal(
      await updatedAtOf(db, PARKED_ID),
      PARKED_IMPORT_AT,
      "THE LOAD-BEARING FACT: `revision_seal` never touches `updated_at`, so the reseal did NOT re-pend the row"
    );

    const secondPass = await runIncrementalPass(db, cursor);
    for (const id of secondPass) {
      everQueued.add(id);
    }
    assert.equal(
      secondPass.includes(PARKED_ID),
      false,
      "no rescue path: the reseal bumped nothing, so the post-reseal scan cannot re-offer the row"
    );

    assert.equal(
      everQueued.has(PARKED_ID),
      true,
      "a sentinel-parked session must be queued by SOME pass; excluding the sentinel from listUpdatedSessionCursorRows strands it from the sync lane forever"
    );
  });
});

test("ISS-9269 CONTROL: from the stranded cursor state only a CONTENT-CHANGED repair re-queues the parked row — the bump the no-bump reseal provably does not make", async () => {
  await withDb(async (db, setClock) => {
    assert.deepEqual(
      await seedParkedRowAndLaterSibling(db, setClock),
      EXPECTED_SEED,
      "precondition: the same seeded fixture as the GUARD case"
    );

    const cursor = coldCursor();
    cursor.watermark = SIBLING_IMPORT_AT;
    cursor.observedTopIds = new Set([SIBLING_ID]);

    assert.deepEqual(
      await runIncrementalPass(db, cursor),
      [],
      "from the stranded state the scan offers nothing — the parked row sits behind the watermark"
    );

    setClock(REPAIR_AT);
    const changed = await db.importer.importSession(
      liveSession(PARKED_ID, { name: "Renamed by a later parse" }),
      Harness.Claude
    );
    assert.equal(changed.skipped, false, "a name change is real content");
    assert.equal(
      await dataRevisionOf(db, PARKED_ID),
      effectiveDataRevision(),
      "the content-changed import also seals the row off the sentinel"
    );
    assert.equal(
      await updatedAtOf(db, PARKED_ID),
      REPAIR_AT,
      "the content branch DOES bump the watermark — this is the difference that decides reachability"
    );

    assert.deepEqual(
      await runIncrementalPass(db, cursor),
      [PARKED_ID],
      "a bumped row lands past the watermark and is re-selected — the only repair shape that rescues a stranded session"
    );
  });
});
