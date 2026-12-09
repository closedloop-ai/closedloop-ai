import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DISPLAYED_STATUS_PARITY_CASES } from "@repo/api/src/agent-session-displayed-status-parity.test-fixtures";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { afterAll, describe, test } from "vitest";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { countSqliteSessionsForFilters } from "../src/main/database/session-aggregate-filters.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { createSqliteSessionSyncSource } from "../src/main/database/sync-source.js";
import { recomputeSessionLastActivityAt } from "../src/main/database/write-core.js";
import { servedSessionActivityAt } from "../src/main/session/session-activity-anchor.js";
import { parseSessionDate } from "../src/main/session/session-instant.js";
import { matchesStatusFilter } from "../src/main/session/session-status-filter-match.js";
import { projectDisplayedSharedStatus } from "../src/main/session/shared-agent-session-status.js";
import { emptyAttributionCache } from "./attribution-test-helpers.js";
import {
  parityCaseEndedAt,
  recentActivityAt,
  staleActivityAt,
} from "./shared-agent-sessions-test-helpers.js";

type SqliteDb = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

const STARTED_AT = "2026-01-01T00:00:00.000Z";
const AWAITING_AT = "2026-01-01T01:30:00.000Z";
const UNPARSABLE_ENDED_AT = "not-a-date";
let opened: { db: SqliteDb; dir: string } | null = null;

async function openDb(): Promise<SqliteDb> {
  if (!opened) {
    const dir = await mkdtemp(path.join(os.tmpdir(), "session-status-parity-"));
    const db = await openSqliteAgentDatabase({
      dataDir: path.join(dir, "agent-dashboard.pgdata"),
      detectBillingMode: () => "api",
      now: () => "2026-06-07T12:00:00.000Z",
    });
    opened = { db, dir };
  }
  return opened.db;
}

afterAll(async () => {
  if (opened) {
    const { db, dir } = opened;
    opened = null;
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

async function clearSessions(db: SqliteDb): Promise<void> {
  await db.run("DELETE FROM events");
  await db.run("DELETE FROM sessions");
}

async function insertRow(
  db: SqliteDb,
  id: string,
  rawStatus: string,
  awaitingInput: boolean,
  endedAt: string | null,
  eventAts: readonly string[],
  startedAt: string | null = STARTED_AT
): Promise<void> {
  await db.run(
    `INSERT INTO sessions
       (id, status, started_at, updated_at, ended_at, harness, billing_mode, awaiting_input_since, ends_with_error)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    id,
    rawStatus,
    startedAt,
    "2026-01-01T01:00:00.000Z",
    endedAt,
    "claude",
    "api",
    awaitingInput ? AWAITING_AT : null,
    null
  );
  for (const [index, eventAt] of eventAts.entries()) {
    await db.run(
      `INSERT INTO events (id, session_id, event_type, created_at)
       VALUES ($1, $2, $3, $4)`,
      `${id}-event-${index}`,
      id,
      "tool_use",
      eventAt
    );
  }
  await db.prisma.write((client) => recomputeSessionLastActivityAt(client, id));
}

async function sqlMatches(db: SqliteDb, facet: string): Promise<boolean> {
  const count = await countSqliteSessionsForFilters(db.prisma, {
    status: facet,
  } as Parameters<typeof countSqliteSessionsForFilters>[1]);
  return count === 1;
}

async function hydrate(db: SqliteDb, id: string): Promise<SyncedAgentSession> {
  const [session] = await createSqliteSessionSyncSource(
    db.prisma
  ).loadSyncedSessions([id], emptyAttributionCache());
  if (!session) {
    throw new Error(`no hydrated session for ${id}`);
  }
  return session;
}

describe("usage-aggregate status predicate parity (ISS-4559)", () => {
  test("the SQL fast path buckets every oracle row exactly as the hydrated fold does", async () => {
    const db = await openDb();
    for (const parityCase of DISPLAYED_STATUS_PARITY_CASES) {
      await clearSessions(db);
      const parityActivityAt = parityCase.staleAnchor
        ? staleActivityAt()
        : recentActivityAt();
      await insertRow(
        db,
        "parity-row",
        parityCase.rawStatus,
        parityCase.awaitingInput,
        parityCaseEndedAt(parityCase),
        [parityActivityAt],
        STARTED_AT
      );
      const session = await hydrate(db, "parity-row");
      for (const [facet, expected] of [
        [SESSION_STATUS.ACTIVE, parityCase.matchedByActiveFacet],
        [SESSION_STATUS.INACTIVE, parityCase.matchedByInactiveFacet],
        [SESSION_STATUS.ERROR, parityCase.matchedByErrorFacet],
        [parityCase.rawStatus, parityCase.matchedByRawStatusFacet],
      ] as const) {
        assert.equal(
          matchesStatusFilter(session, facet),
          expected,
          `hydrated ${facet}: ${parityCase.name}`
        );
        assert.equal(
          await sqlMatches(db, facet),
          expected,
          `SQL ${facet}: ${parityCase.name}`
        );
      }
    }
  });

  test("a row awaiting input or long silent over a stored `active` still badges and facets Active", async () => {
    const db = await openDb();
    for (const [name, awaitingInput, activityAt] of [
      ["waiting-row", true, recentActivityAt()],
      ["stale-row", false, staleActivityAt()],
    ] as const) {
      await clearSessions(db);
      await insertRow(db, name, SESSION_STATUS.ACTIVE, awaitingInput, null, [
        activityAt,
      ]);
      const session = await hydrate(db, name);

      assert.equal(
        projectDisplayedSharedStatus(session),
        SESSION_STATUS.ACTIVE,
        `badge: ${name}`
      );
      assert.equal(
        matchesStatusFilter(session, SESSION_STATUS.ACTIVE),
        true,
        `hydrated active: ${name}`
      );
      assert.equal(
        await sqlMatches(db, SESSION_STATUS.ACTIVE),
        true,
        `SQL active: ${name}`
      );

      for (const terminal of [
        SESSION_STATUS.INACTIVE,
        SESSION_STATUS.ERROR,
      ] as const) {
        assert.equal(
          matchesStatusFilter(session, terminal),
          false,
          `hydrated ${terminal}: ${name}`
        );
        assert.equal(
          await sqlMatches(db, terminal),
          false,
          `SQL ${terminal}: ${name}`
        );
      }
    }
  });

  test("a stored `active` row whose recorded end is unparsable stays in Active on both paths", async () => {
    const db = await openDb();
    await clearSessions(db);
    await insertRow(
      db,
      "unparsable-end",
      SESSION_STATUS.ACTIVE,
      false,
      UNPARSABLE_ENDED_AT,
      [recentActivityAt()]
    );
    const session = await hydrate(db, "unparsable-end");

    assert.equal(matchesStatusFilter(session, SESSION_STATUS.ACTIVE), true);
    assert.equal(await sqlMatches(db, SESSION_STATUS.ACTIVE), true);

    for (const terminal of [
      SESSION_STATUS.INACTIVE,
      SESSION_STATUS.ERROR,
    ] as const) {
      assert.equal(
        matchesStatusFilter(session, terminal),
        false,
        `hydrated ${terminal}`
      );
      assert.equal(await sqlMatches(db, terminal), false, `SQL ${terminal}`);
    }
  });

  test("the hydrated activity anchor is the instant the stored column holds", async () => {
    const db = await openDb();
    for (const [name, startedAt, eventAts] of [
      ["no anchor at all", null, []],
      ["start floor only", STARTED_AT, []],
      ["events over the floor", STARTED_AT, [recentActivityAt()]],
      [
        "unreadable start and event",
        "not-a-timestamp",
        ["!not-a-timestamp", recentActivityAt()],
      ],
    ] as const) {
      await clearSessions(db);
      await insertRow(
        db,
        "anchor-row",
        SESSION_STATUS.ACTIVE,
        false,
        null,
        eventAts,
        startedAt
      );
      const session = await hydrate(db, "anchor-row");
      const [row] = await db.prisma.read((reader) =>
        reader.$queryRawUnsafe<{ last_activity_at: string }[]>(
          "SELECT last_activity_at FROM sessions WHERE id = $1",
          "anchor-row"
        )
      );
      assert.equal(
        servedSessionActivityAt(session).getTime(),
        parseSessionDate(row?.last_activity_at ?? "").getTime(),
        `${name}: the derived anchor must be the stored column's instant`
      );
    }
  });

  test("an unrecognized stored spelling answers its own spelling, not Active, on both paths", async () => {
    const db = await openDb();
    await clearSessions(db);
    await insertRow(db, "running", "running", false, null, [
      recentActivityAt(),
    ]);
    const session = await hydrate(db, "running");
    for (const [facet, expected] of [
      [SESSION_STATUS.ACTIVE, false],
      ["unknown", false],
      ["running", true],
    ] as const) {
      assert.equal(await sqlMatches(db, facet), expected, `SQL ${facet}`);
      assert.equal(
        matchesStatusFilter(session, facet),
        expected,
        `hydrated ${facet}`
      );
    }
  });
});
