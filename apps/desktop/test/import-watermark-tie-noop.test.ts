import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { test } from "vitest";
import type { NormalizedSession } from "../src/main/collectors/types.js";
import type { SqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { openTestDb } from "./agent-db-test-utils.js";
import { makePopulatedSession } from "./normalized-session-test-utils.js";
import {
  selectedSince,
  updatedAtOf,
} from "./session-sync-cursor-test-utils.js";

const SESSION_ID = "iss8871-session";
const LIVE_FILE_MTIME_MS = Date.parse("2026-06-07T11:55:00.000Z");
const SEED_AT = "2026-06-07T11:50:00.000Z";
const TIE_AT = "2026-06-07T12:00:00.000Z";
const TIE_STEP_ONE = "2026-06-07T12:00:00.001Z";
const TIE_STEP_TWO = "2026-06-07T12:00:00.002Z";
const UNADVANCEABLE_AT = "9999-12-31T23:59:59.999Z";
const SEEDED_ENDED_AT = "2026-06-07T11:00:00.000Z";
const RESUMED_ENDED_AT = "2026-06-07T11:30:00.000Z";
const APPENDED_TURN_AT = "2026-06-07T10:02:00.000Z";
const RENAMED = "Renamed by a later parse";
const EVENTS = "events";

type Db = SqliteAgentDatabase;
type SetClock = (at: string) => void;

function liveSession(): NormalizedSession {
  return makePopulatedSession({
    sessionId: SESSION_ID,
    fileModifiedAt: LIVE_FILE_MTIME_MS,
    endedAt: SEEDED_ENDED_AT,
  });
}

function terminalSession(): NormalizedSession {
  return { ...liveSession(), fileModifiedAt: null };
}

async function withDb(run: (db: Db, setClock: SetClock) => Promise<void>) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss8871-"));
  let clock = SEED_AT;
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

function sessionColumn(db: Db, column: string): Promise<string | null> {
  return db.prisma.client
    .$queryRawUnsafe<{ value: string | null }[]>(
      `SELECT ${column} AS value FROM sessions WHERE id = $1`,
      SESSION_ID
    )
    .then((rows) => rows[0]?.value ?? null);
}

function countEvents(db: Db): Promise<number> {
  return db.prisma.client
    .$queryRawUnsafe<{ n: number }[]>(
      `SELECT COUNT(*) AS n FROM ${EVENTS} WHERE session_id = $1`,
      SESSION_ID
    )
    .then((rows) => Number(rows[0]?.n ?? 0));
}

function settleWatermark(db: Db, at: string): Promise<unknown> {
  return db.prisma.write((client) =>
    client.$executeRawUnsafe(
      "UPDATE sessions SET updated_at = $1 WHERE id = $2",
      at,
      SESSION_ID
    )
  );
}

async function seedTiedSession(
  db: Db,
  setClock: SetClock,
  session: NormalizedSession
): Promise<{ updatedAt: string; owedToCloud: string[] }> {
  await db.importer.importSession(session, "claude");
  await settleWatermark(db, TIE_AT);
  setClock(TIE_AT);
  return {
    updatedAt: await updatedAtOf(db, SESSION_ID),
    owedToCloud: await selectedSince(db, TIE_AT, [SESSION_ID]),
  };
}

const TIED_SEED = { updatedAt: TIE_AT, owedToCloud: [] };

test("ISS-8871: the gate's content write on the stored watermark's own timestamp still leaves the session selectable", async () => {
  await withDb(async (db, setClock) => {
    assert.deepEqual(
      await seedTiedSession(db, setClock, liveSession()),
      TIED_SEED
    );

    await db.importer.importSession(
      { ...liveSession(), name: RENAMED },
      "claude"
    );

    assert.equal(
      await sessionColumn(db, "name"),
      RENAMED,
      "precondition: the content branch is the writer that ran"
    );
    assert.equal(
      await updatedAtOf(db, SESSION_ID),
      TIE_STEP_ONE,
      "a tied content write must step forward, not write the stored value back"
    );
    assert.deepEqual(
      await selectedSince(db, TIE_AT, [SESSION_ID]),
      [SESSION_ID],
      "the tied-top NOT IN exclusion makes an unmoved watermark permanently unselectable"
    );
  });
});

test("ISS-8871: the gate's reactivation write on the stored watermark's own timestamp still leaves the session selectable", async () => {
  await withDb(async (db, setClock) => {
    assert.deepEqual(
      await seedTiedSession(db, setClock, terminalSession()),
      TIED_SEED
    );
    assert.equal(
      await sessionColumn(db, "status"),
      SESSION_STATUS.INACTIVE,
      "precondition: the seed landed terminal, so the re-import can reactivate it"
    );

    await db.importer.importSession(liveSession(), "claude");

    assert.equal(
      await sessionColumn(db, "status"),
      SESSION_STATUS.ACTIVE,
      "precondition: the reactivation branch is the writer that ran"
    );
    assert.equal(await updatedAtOf(db, SESSION_ID), TIE_STEP_ONE);
    assert.deepEqual(
      await selectedSince(db, TIE_AT, [SESSION_ID]),
      [SESSION_ID],
      "a reactivation the cloud never learns about leaves the session shown as ended"
    );
  });
});

test("ISS-8871: the terminal status heal on the stored watermark's own timestamp still leaves the session selectable", async () => {
  await withDb(async (db, setClock) => {
    assert.deepEqual(
      await seedTiedSession(db, setClock, terminalSession()),
      TIED_SEED
    );
    assert.equal(
      await sessionColumn(db, "status"),
      SESSION_STATUS.INACTIVE,
      "precondition: the seed landed inactive, so the heal has a classification to flip"
    );

    await db.importer.importSession(
      { ...terminalSession(), endedOnUnrecoveredError: true },
      "claude"
    );

    assert.equal(
      await sessionColumn(db, "status"),
      SESSION_STATUS.ERROR,
      "precondition: the status-heal arm is the writer that ran"
    );
    assert.equal(await updatedAtOf(db, SESSION_ID), TIE_STEP_ONE);
    assert.deepEqual(
      await selectedSince(db, TIE_AT, [SESSION_ID]),
      [SESSION_ID],
      "a heal the cloud never learns about keeps showing the failed run as finished"
    );
  });
});

test("ISS-8871: the terminal ended_at advance on the stored watermark's own timestamp still leaves the session selectable", async () => {
  await withDb(async (db, setClock) => {
    assert.deepEqual(
      await seedTiedSession(db, setClock, terminalSession()),
      TIED_SEED
    );
    assert.equal(
      await sessionColumn(db, "ended_at"),
      SEEDED_ENDED_AT,
      "precondition: the frozen end the fresh parse must outrun"
    );

    await db.importer.importSession(
      { ...terminalSession(), endedAt: RESUMED_ENDED_AT },
      "claude"
    );

    assert.equal(
      await sessionColumn(db, "ended_at"),
      RESUMED_ENDED_AT,
      "precondition: the ended_at advance is the writer that ran"
    );
    assert.equal(await updatedAtOf(db, SESSION_ID), TIE_STEP_ONE);
    assert.deepEqual(
      await selectedSince(db, TIE_AT, [SESSION_ID]),
      [SESSION_ID],
      "ISS-5182 made ended_at authoritative for duration; a stranded advance keeps the truncated one in the cloud"
    );
  });
});

test("ISS-8871: a tied content write plus a co-occurring event change leaves the session selected on the gate's step alone", async () => {
  await withDb(async (db, setClock) => {
    assert.deepEqual(
      await seedTiedSession(db, setClock, liveSession()),
      TIED_SEED
    );
    const eventsBefore = await countEvents(db);

    await db.importer.importSession(
      {
        ...liveSession(),
        name: RENAMED,
        turnDurations: [{ durationMs: 4200, timestamp: APPENDED_TURN_AT }],
      },
      "claude"
    );

    assert.equal(
      await sessionColumn(db, "name"),
      RENAMED,
      "precondition: the gate's content write ran"
    );
    assert.equal(
      await countEvents(db),
      eventsBefore + 1,
      "precondition: the events group committed a change of its own"
    );
    assert.equal(
      await updatedAtOf(db, SESSION_ID),
      TIE_STEP_ONE,
      "the gate's step is what carries both signals; the events group rides it"
    );
    assert.deepEqual(
      await selectedSince(db, TIE_AT, [SESSION_ID]),
      [SESSION_ID],
      "a content change and a co-occurring event change must not strand together"
    );
  });
});

test("ISS-8871: the data-revision rebuild's own watermark bump advances past the terminal heal it follows", async () => {
  await withDb(async (db, setClock) => {
    assert.deepEqual(
      await seedTiedSession(db, setClock, terminalSession()),
      TIED_SEED
    );

    const rebuilt = await db.rebuildSessionFromParse(
      { ...terminalSession(), endedOnUnrecoveredError: true },
      "claude"
    );

    assert.equal(rebuilt.rebuilt, true, "precondition: the rebuild ran");
    assert.equal(
      rebuilt.needsResync,
      true,
      "precondition: a child-row signal changed, so the rebuild owes its own bump"
    );
    assert.equal(
      await sessionColumn(db, "status"),
      SESSION_STATUS.ERROR,
      "precondition: the status heal is the writer the rebuild's bump follows"
    );
    assert.equal(
      await updatedAtOf(db, SESSION_ID),
      TIE_STEP_TWO,
      "the heal's step then the rebuild's own step — never back down to the shared clock"
    );
    assert.deepEqual(
      await selectedSince(db, TIE_AT, [SESSION_ID]),
      [SESSION_ID],
      "a rebuild that regresses the watermark strands both its own change and the heal"
    );
  });
});

test("ISS-8871: an unadvanceable watermark is LEFT ALONE by both gate writers, which still land their own columns", async () => {
  await withDb(async (db, setClock) => {
    assert.deepEqual(
      await seedTiedSession(db, setClock, terminalSession()),
      TIED_SEED
    );
    await settleWatermark(db, UNADVANCEABLE_AT);

    await db.importer.importSession(
      { ...liveSession(), name: RENAMED },
      "claude"
    );

    assert.equal(
      await sessionColumn(db, "name"),
      RENAMED,
      "the content write still lands its own columns"
    );
    assert.equal(
      await sessionColumn(db, "status"),
      SESSION_STATUS.ACTIVE,
      "the reactivation write still lands its own columns"
    );
    assert.equal(
      await updatedAtOf(db, SESSION_ID),
      UNADVANCEABLE_AT,
      "no orderable successor exists, so the column is declined — never overwritten with a value that sorts below it"
    );
  });
});

test("ISS-8871: an unadvanceable watermark is LEFT ALONE by both terminal-end writers, which still land their own columns", async () => {
  await withDb(async (db, setClock) => {
    assert.deepEqual(
      await seedTiedSession(db, setClock, terminalSession()),
      TIED_SEED
    );
    await settleWatermark(db, UNADVANCEABLE_AT);

    await db.importer.importSession(
      {
        ...terminalSession(),
        endedAt: RESUMED_ENDED_AT,
        endedOnUnrecoveredError: true,
      },
      "claude"
    );

    assert.equal(
      await sessionColumn(db, "ended_at"),
      RESUMED_ENDED_AT,
      "the ended_at advance still lands its own columns"
    );
    assert.equal(
      await sessionColumn(db, "status"),
      SESSION_STATUS.ERROR,
      "the status heal still lands its own columns"
    );
    assert.equal(
      await updatedAtOf(db, SESSION_ID),
      UNADVANCEABLE_AT,
      "no orderable successor exists, so the column is declined — never overwritten with a value that sorts below it"
    );
  });
});
