import assert from "node:assert/strict";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { test } from "vitest";
import { sweepExpiredSessions } from "../src/main/database/session-maintenance.js";
import { openTestPrisma } from "./prisma-test-utils.js";
import {
  maintenanceFacadeFor,
  NOW,
  type SeedSessionRow,
  type Store,
  seedSessions,
} from "./session-sweep-fixtures.js";

const CURRENT_REVISION = 42;

const IMPORT_PENDING_SENTINEL = -1;
const MAINTENANCE_STALE_SENTINEL = 0;
const OLDEST_REAL_REVISION = 1;
const ABOVE_CURRENT_REVISION = CURRENT_REVISION + 1;

const STALE_REVISIONS = [
  IMPORT_PENDING_SENTINEL,
  MAINTENANCE_STALE_SENTINEL,
  OLDEST_REAL_REVISION,
  ABOVE_CURRENT_REVISION,
] as const;

const ALL_REVISIONS = [...STALE_REVISIONS, CURRENT_REVISION] as const;

const RETENTION_DAYS = 90;
const MS_PER_DAY = 86_400_000;
const NOW_MS = new Date(NOW).valueOf();
const OUTSIDE_WINDOW = new Date(
  NOW_MS - (RETENTION_DAYS + 1) * MS_PER_DAY
).toISOString();
const INSIDE_WINDOW = new Date(
  NOW_MS - (RETENTION_DAYS - 1) * MS_PER_DAY
).toISOString();
const AT_BOUND = new Date(NOW_MS - RETENTION_DAYS * MS_PER_DAY).toISOString();

function sessionRow(
  id: string,
  status: string,
  lastActivityAt: string,
  dataRevision: number
): SeedSessionRow {
  return {
    id,
    status,
    updatedAt: lastActivityAt,
    lastActivityAt,
    startedAt: lastActivityAt,
    endsWithError: null,
    dataRevision,
  };
}

function idFor(prefix: string, revision: number): string {
  return `${prefix}-rev${revision}`;
}

async function selectedIds(
  prisma: Awaited<ReturnType<typeof openTestPrisma>>["prisma"]
): Promise<string[]> {
  const rows =
    await maintenanceFacadeFor(prisma).listStaleRevisionSessions(
      CURRENT_REVISION
    );
  return rows.map((row) => row.id).sort();
}

async function survivingIds(store: Store): Promise<string[]> {
  const result = await store.query<{ id: string }>(
    "SELECT id FROM sessions ORDER BY id"
  );
  return result.rows.map((row) => row.id);
}

test("ISS-9283: stale-revision selection is a set inequality with no floor — sentinels, revision 1, and an above-current revision are all selected", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSessions(
      store,
      ALL_REVISIONS.map((revision) =>
        sessionRow(
          idFor("stale", revision),
          SESSION_STATUS.INACTIVE,
          INSIDE_WINDOW,
          revision
        )
      )
    );

    assert.deepEqual(
      await selectedIds(prisma),
      STALE_REVISIONS.map((revision) => idFor("stale", revision)).sort(),
      "selection is not the exact complement of the current revision"
    );

    const currentId = idFor("stale", CURRENT_REVISION);
    await store.query("UPDATE sessions SET data_revision = $1 WHERE id = $2", [
      ABOVE_CURRENT_REVISION,
      currentId,
    ]);
    assert.deepEqual(
      await selectedIds(prisma),
      ALL_REVISIONS.map((revision) => idFor("stale", revision)).sort(),
      "a row moved off the current revision was not newly selected"
    );
  } finally {
    await close();
  }
});

test("ISS-9283: the 90-day retention sweep is revision-blind and bounded at exactly 90 days — outcome is purely status and last activity", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    const rows: SeedSessionRow[] = [];
    for (const revision of ALL_REVISIONS) {
      rows.push(
        sessionRow(
          idFor("expired", revision),
          SESSION_STATUS.INACTIVE,
          OUTSIDE_WINDOW,
          revision
        ),
        sessionRow(
          idFor("recent", revision),
          SESSION_STATUS.ERROR,
          INSIDE_WINDOW,
          revision
        ),
        sessionRow(
          idFor("active", revision),
          SESSION_STATUS.ACTIVE,
          OUTSIDE_WINDOW,
          revision
        ),
        sessionRow(
          idFor("bound", revision),
          SESSION_STATUS.INACTIVE,
          AT_BOUND,
          revision
        )
      );
    }
    await seedSessions(store, rows);

    const { purged } = await sweepExpiredSessions(prisma, NOW);

    assert.equal(
      purged,
      ALL_REVISIONS.length,
      "the purge count is not one per revision — some revision changed the outcome"
    );
    assert.deepEqual(
      await survivingIds(store),
      ALL_REVISIONS.flatMap((revision) => [
        idFor("active", revision),
        idFor("bound", revision),
        idFor("recent", revision),
      ]).sort(),
      "survivors are not exactly the at-bound, in-window terminal and out-of-window non-terminal rows at every revision"
    );
  } finally {
    await close();
  }
});
