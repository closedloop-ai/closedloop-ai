import { Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { log } from "@repo/observability/log";
import { Client } from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readSessionLinkFactsParity } from "@/__tests__/support/stored-values/derived-branch-oracle/session-link-facts";
import { drainUntilQuiescent } from "@/__tests__/support/stored-values/drain-until-quiescent";
import {
  createBranches,
  createSession,
  linkWrote,
  seedWorld,
} from "@/__tests__/support/stored-values/session-link-facts.test-fixtures";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { sessionLinkFactsStoredValue } from "@/app/branches/stored-values/branch-session-link-facts";
import { drainStoredValues } from "@/app/stored-values/drain";
import { recordStoredValueFailure } from "@/app/stored-values/drain-failure";
import { StoredValueLogEvent } from "@/app/stored-values/drain-log";
import { resolveStoredValueMarks } from "@/app/stored-values/drain-resolve";

const DATABASE_URL = keys().DATABASE_URL;
const organizations = createCommittedTestOrganizationTracker();
const FOUNDATION_RELATIONS = [
  "stored_value_marks",
  "stored_value_marks_pkey",
  "stored_value_marks_organization_id_id_idx",
  "stored_value_marks_id_seq",
];

type QueueRow = {
  attempts: number;
  parked: boolean;
  dueInMinutes: number;
};

async function readQueueRow(target: string): Promise<QueueRow | undefined> {
  const [row] = await withDb((db) =>
    db.$queryRaw<QueueRow[]>(Prisma.sql`
      SELECT attempts, parked_at IS NOT NULL AS parked,
             extract(epoch FROM next_attempt_at - now())::float / 60 AS "dueInMinutes"
      FROM stored_value_queue
      WHERE value_key = ${sessionLinkFactsStoredValue.key} AND target_key = ${target}
    `)
  );
  return row;
}

function makeDue(target: string): Promise<number> {
  return withDb((db) =>
    db.$executeRaw(Prisma.sql`
      UPDATE stored_value_queue SET next_attempt_at = now()
      WHERE target_key = ${target}
    `)
  );
}

function failRecomputeOf(target: string): void {
  const recompute = sessionLinkFactsStoredValue.recomputeSql;
  vi.spyOn(sessionLinkFactsStoredValue, "recomputeSql").mockImplementation(
    (organizationId, ids) =>
      ids.includes(target)
        ? Prisma.sql`SELECT ${target}::text AS target_id, (1 / 0) > 0 AS has_wrote_session, 0 AS session_count`
        : recompute(organizationId, ids)
  );
}

function drainOnce() {
  return drainStoredValues({
    budgetMs: 60_000,
  });
}

function parkEvents(errorSpy: { mock: { calls: unknown[][] } }): unknown[] {
  return errorSpy.mock.calls
    .filter(([event]) => event === StoredValueLogEvent.TargetParked)
    .map(([, fields]) => fields);
}

describe.skipIf(!DATABASE_URL)("ISS-13964 stored-value park and locks", () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await organizations.cleanup();
  });

  it("parks at 10 attempts, unparks an hour out on a re-dirty, re-parks, then settles", async () => {
    const world = await seedWorld(organizations);
    const [branch = ""] = await createBranches(world, 1);
    await drainUntilQuiescent();
    const errorSpy = vi.spyOn(log, "error");
    failRecomputeOf(branch);

    await linkWrote(world, [await createSession(world)], branch);
    await drainOnce();
    expect(await readQueueRow(branch)).toMatchObject({
      attempts: 1,
      parked: false,
    });
    await withDb((db) =>
      db.$executeRaw(Prisma.sql`
        UPDATE stored_value_queue SET attempts = 9, next_attempt_at = now()
        WHERE target_key = ${branch}
      `)
    );
    await drainOnce();
    expect(await readQueueRow(branch)).toMatchObject({
      attempts: 10,
      parked: true,
    });
    expect(parkEvents(errorSpy)).toEqual([
      expect.objectContaining({ targetKey: branch, reparked: false }),
    ]);

    await linkWrote(world, [await createSession(world)], branch);
    await drainOnce();
    const unparked = await readQueueRow(branch);
    expect(unparked).toMatchObject({ attempts: 10, parked: false });
    expect(unparked?.dueInMinutes).toBeGreaterThan(59);

    await makeDue(branch);
    await drainOnce();
    expect(await readQueueRow(branch)).toMatchObject({ parked: true });
    expect(parkEvents(errorSpy)).toEqual([
      expect.objectContaining({ reparked: false }),
      expect.objectContaining({ targetKey: branch, reparked: true }),
    ]);

    vi.mocked(sessionLinkFactsStoredValue.recomputeSql).mockRestore();
    await linkWrote(world, [await createSession(world)], branch);
    await drainOnce();
    await makeDue(branch);
    await drainUntilQuiescent();
    expect(await readQueueRow(branch)).toBeUndefined();
    const facts = await withDb((db) =>
      readSessionLinkFactsParity(db, world.organizationId)
    );
    expect(facts.stored).toEqual(facts.oracle);
    expect(facts.stored).toEqual([
      { branchId: branch, hasWroteSession: true, sessionCount: 3 },
    ]);
  });

  it("records no attempt on a row re-dirtied since its claim, and never parks a timeout", async () => {
    const world = await seedWorld(organizations);
    const [branch = ""] = await createBranches(world, 1);
    await drainUntilQuiescent();
    await linkWrote(world, [await createSession(world)], branch);
    await resolveStoredValueMarks({
      valueKeys: [sessionLinkFactsStoredValue.key],
    });
    const [queued] = await withDb((db) =>
      db.$queryRaw<{ dirtySeq: string }[]>(Prisma.sql`
        SELECT dirty_seq::text AS "dirtySeq" FROM stored_value_queue
        WHERE value_key = ${sessionLinkFactsStoredValue.key} AND target_key = ${branch}
      `)
    );
    const dirtySeq = queued?.dirtySeq ?? "";
    const target = {
      valueKey: sessionLinkFactsStoredValue.key,
      targetKey: branch,
      organizationId: world.organizationId,
      dirtySeq,
      attempts: 9,
    };

    const stale = await recordStoredValueFailure(
      { ...target, dirtySeq: String(BigInt(dirtySeq) - 1n) },
      "22012"
    );
    expect(stale).toEqual({ parked: false });
    expect(await readQueueRow(branch)).toMatchObject({
      attempts: 0,
      parked: false,
    });

    expect(await recordStoredValueFailure(target, "57014")).toEqual({
      parked: false,
    });
    expect(await readQueueRow(branch)).toMatchObject({
      attempts: 10,
      parked: false,
    });

    expect(await recordStoredValueFailure(target, "22012")).toEqual({
      parked: true,
    });
    expect(await readQueueRow(branch)).toMatchObject({ parked: true });
  });

  it("holds the same non-advisory lock entries writing 2,000 sessions as 100, and constant foundation locks", async () => {
    const world = await seedWorld(organizations);
    const [branch = ""] = await createBranches(world, 1);
    const small = await locksWritingSessions(world, branch, 100);
    const large = await locksWritingSessions(world, branch, 2000);
    expect(large.advisory - small.advisory).toBe(1900);
    expect(large.total - large.advisory).toBe(small.total - small.advisory);
    expect(large.foundation).toBe(small.foundation);
    expect(small.foundation).toBeGreaterThan(0);
  });
});

async function locksWritingSessions(
  world: Awaited<ReturnType<typeof seedWorld>>,
  branch: string,
  sessions: number
): Promise<{ total: number; advisory: number; foundation: number }> {
  const client = new Client({ connectionString: DATABASE_URL });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `WITH created AS (
         INSERT INTO artifacts (id, organization_id, type, name, status, created_by_id, updated_at)
         SELECT gen_random_uuid(), $1, 'SESSION', 'iss13964-lock', 'inactive', $2, now()
         FROM generate_series(1, $4::int)
         RETURNING id
       ), details AS (
         INSERT INTO session_detail (artifact_id, organization_id, compute_target_id, external_session_id,
           session_started_at, session_updated_at, last_activity_at, updated_at)
         SELECT id, $1, $3, id::text, now(), now(), now(), now() FROM created
       )
       INSERT INTO artifact_links (id, organization_id, source_id, target_id, link_type, metadata, branch_participation)
       SELECT gen_random_uuid(), $1, id, $5, 'RELATES_TO', '{"linkKind":"session_branch"}', 'wrote' FROM created`,
      [world.organizationId, world.ownerId, world.targets[0], sessions, branch]
    );
    const result = await client.query<{
      total: number;
      advisory: number;
      foundation: number;
    }>(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE locktype = 'advisory')::int AS advisory,
              count(*) FILTER (WHERE relation::regclass::text = ANY ($1))::int AS foundation
       FROM pg_locks WHERE pid = pg_backend_pid()`,
      [FOUNDATION_RELATIONS]
    );
    return result.rows[0] ?? { total: 0, advisory: 0, foundation: 0 };
  } finally {
    await client.query("ROLLBACK");
    await client.end();
  }
}
