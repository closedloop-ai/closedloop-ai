import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { describe, test } from "vitest";
import {
  AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
  AGENT_COMPONENT_INVOCATION_SYNC_STATE_SESSION_ID,
  buildAgentComponentInvocationSyncSourceKey,
} from "../src/main/agent-sync/agent-component-invocation-sync-constants.js";
import {
  MAX_PENDING_INVOCATION_DELIVERY_PARTS as MAX_PENDING,
  selectPromotableInvocationSessions,
  selectSessionsWithinPartBudget,
} from "../src/main/database/invocation-sync-pending-templates.js";
import { OutboxStatus } from "../src/shared/sync-lane-contract.js";
import {
  type Db,
  makeInvocationSyncDir,
  NOW,
  openDb,
  SKILL_CONTENT_V1,
  skillSession,
} from "./helpers/invocation-sync-fixtures.js";

const JAMMED_ATTEMPTS = 3;
const OLDER_TEMPLATE_PENDING_SINCE = "2026-01-01T00:00:00.000Z";

describe("ISS-5789 invocation sync promotion", () => {
  test("ISS-10379: template enqueue and target promotion stamp pending_since", async () => {
    const dir = await makeInvocationSyncDir("aci-pending-since-");
    const db = await openDb(dir);
    try {
      const sessionId = "session-pending-since";
      await db.importer.importSession(
        skillSession(sessionId, [SKILL_CONTENT_V1]),
        "claude"
      );

      assert.deepEqual(
        await readPendingSince(
          db,
          AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
          sessionId
        ),
        [NOW],
        "the template producer records when its delivery debt begins"
      );
      await db.run(
        `UPDATE agent_component_invocation_sync_outbox
            SET pending_since = ?
          WHERE source_key = ? AND external_session_id = ?`,
        OLDER_TEMPLATE_PENDING_SINCE,
        AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
        sessionId
      );

      const target = buildAgentComponentInvocationSyncSourceKey(
        "target-pending-since"
      );
      const prepare = db.syncSource.prepareInvocationSyncTarget;
      assert.ok(prepare);
      await prepare(target, AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY, 10);

      const promotedPendingSince = await readPendingSince(
        db,
        target,
        sessionId
      );
      assert.equal(promotedPendingSince.length, 1);
      assert.ok(
        promotedPendingSince[0] &&
          promotedPendingSince[0] > OLDER_TEMPLATE_PENDING_SINCE,
        "promotion stamps fresh delivery debt instead of copying template age"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("an undrainable delivery row does not block promotion of other sessions", async () => {
    const dir = await makeInvocationSyncDir("aci-jam-");
    const db = await openDb(dir);
    try {
      await db.importer.importSession(
        skillSession("session-jam-a", [SKILL_CONTENT_V1]),
        "claude"
      );
      await db.importer.importSession(
        skillSession("session-jam-b", [SKILL_CONTENT_V1]),
        "claude"
      );
      const target = buildAgentComponentInvocationSyncSourceKey("target-jam");
      const prepare = db.syncSource.prepareInvocationSyncTarget;
      const load = db.syncSource.loadReadyInvocationSyncParts;
      const retry = db.syncSource.recordInvocationSyncRetry;
      assert.ok(prepare && load && retry);

      await prepare(target, AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY, 1);
      const jammed = await load(target, NOW, 10);
      assert.equal(jammed.length, 1);
      assert.equal(jammed[0]?.part.externalSessionId, "session-jam-a");

      await retry(
        target,
        jammed[0]?.part ?? assert.fail("missing jammed part"),
        {
          attemptCount: JAMMED_ATTEMPTS,
          permanentAttemptCount: 0,
          nextAttemptAt: NOW,
          error: "session_missing",
          laneStalledSince: null,
        }
      );

      await prepare(target, AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY, 10);
      const afterJam = await load(target, NOW, 10);

      const promotedSessionIds = afterJam
        .map((entry) => entry.part.externalSessionId)
        .sort();
      assert.deepEqual(
        promotedSessionIds,
        ["session-jam-a", "session-jam-b"],
        "the healthy session must promote while the jammed one is still pending"
      );

      const jammedRows = await db.prisma.client.$queryRawUnsafe<
        { status: string; attempt_count: number; last_error: string | null }[]
      >(
        `SELECT status, attempt_count, last_error
           FROM agent_component_invocation_sync_outbox
          WHERE source_key = $1 AND external_session_id = $2`,
        target,
        "session-jam-a"
      );
      assert.equal(jammedRows.length, 1);
      assert.equal(jammedRows[0]?.status, OutboxStatus.Pending);
      assert.equal(
        Number(jammedRows[0]?.attempt_count),
        JAMMED_ATTEMPTS,
        "promotion must not reset the jammed row's retry budget"
      );
      assert.equal(jammedRows[0]?.last_error, "session_missing");
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("promotion still throttles once the delivery queue reaches its depth ceiling", async () => {
    const dir = await makeInvocationSyncDir("aci-depth-");
    const db = await openDb(dir);
    try {
      await db.importer.importSession(
        skillSession("session-depth-a", [SKILL_CONTENT_V1]),
        "claude"
      );
      const target = buildAgentComponentInvocationSyncSourceKey("target-depth");
      const prepare = db.syncSource.prepareInvocationSyncTarget;
      const load = db.syncSource.loadReadyInvocationSyncParts;
      assert.ok(prepare && load);

      await prepare(target, AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY, 10);
      const promoted = await load(target, NOW, MAX_PENDING + 10);
      assert.equal(promoted.length, 1);

      await seedPendingDeliveryRows(db, target, MAX_PENDING - promoted.length);
      assert.equal(await countPending(db, target), MAX_PENDING);

      await db.importer.importSession(
        skillSession("session-depth-b", [SKILL_CONTENT_V1]),
        "claude"
      );
      await prepare(target, AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY, 10);

      assert.equal(
        await countPending(db, target),
        MAX_PENDING,
        "at the ceiling, promotion must add nothing to the delivery queue"
      );
      assert.equal(
        await countPendingForSession(db, target, "session-depth-b"),
        0,
        "the new session must not be promoted while the queue is at depth"
      );

      await db.prisma.write((client) =>
        client.$executeRawUnsafe(
          `DELETE FROM agent_component_invocation_sync_outbox
            WHERE source_key = $1 AND external_session_id LIKE $2`,
          target,
          `${SEEDED_SESSION_PREFIX}%`
        )
      );
      await prepare(target, AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY, 10);

      assert.ok(
        (await countPendingForSession(db, target, "session-depth-b")) > 0,
        "below the ceiling the same session must promote"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("promotion pages past a fully blocked candidate page to reach a healthy session", async () => {
    const dir = await makeInvocationSyncDir("aci-scan-");
    const db = await openDb(dir);
    try {
      const target = buildAgentComponentInvocationSyncSourceKey("target-scan");
      await seedTemplateRevision(db);
      for (let index = 0; index < BLOCKED_PAGE_SESSIONS; index++) {
        const sessionId = `${BLOCKED_SESSION_PREFIX}${`${index}`.padStart(3, "0")}`;
        await seedTemplateSession(db, sessionId, `${index + 10}`, 1);
        await seedDeliveryRows(db, target, sessionId, `${index}`, 1);
        await seedCursor(db, target, sessionId, `${index}`, 1);
      }
      await seedTemplateSession(db, HEALTHY_SESSION_ID, "99", 1);

      const prepare = db.syncSource.prepareInvocationSyncTarget;
      assert.ok(prepare);
      await prepare(
        target,
        AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
        BLOCKED_PAGE_SESSIONS
      );

      assert.ok(
        (await countPendingForSession(db, target, HEALTHY_SESSION_ID)) > 0,
        "a healthy session behind a fully blocked page must still be promoted"
      );
      assert.equal(
        await countPendingForSession(
          db,
          target,
          `${BLOCKED_SESSION_PREFIX}000`
        ),
        1,
        "a blocked session must be skipped, not re-cloned"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("promotion admits candidates against the parts they add, not just the depth already queued", async () => {
    const dir = await makeInvocationSyncDir("aci-admit-");
    const db = await openDb(dir);
    try {
      const target = buildAgentComponentInvocationSyncSourceKey("target-admit");
      await seedTemplateRevision(db);
      await seedPendingDeliveryRows(db, target, MAX_PENDING - 1);
      for (let index = 0; index < OVERSIZED_GENERATIONS; index++) {
        await seedTemplateSession(
          db,
          `${OVERSIZED_SESSION_PREFIX}${index}`,
          `${100 + index}`,
          OVERSIZED_GENERATION_PARTS
        );
      }

      const prepare = db.syncSource.prepareInvocationSyncTarget;
      assert.ok(prepare);
      await prepare(
        target,
        AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
        OVERSIZED_GENERATIONS
      );

      const afterPass = await countPending(db, target);
      assert.ok(
        afterPass <= MAX_PENDING - 1 + OVERSIZED_GENERATION_PARTS,
        `one pass may overshoot by at most a single oversized generation, but the queue reached ${afterPass}`
      );
      const promotedSessions = await countPromotedSessions(
        db,
        target,
        OVERSIZED_SESSION_PREFIX
      );
      assert.equal(
        promotedSessions,
        1,
        "an oversized generation must be promoted alone, never stacked with others"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("promotion stops admitting once the next generation would cross the ceiling", async () => {
    const dir = await makeInvocationSyncDir("aci-fit-");
    const db = await openDb(dir);
    try {
      const target = buildAgentComponentInvocationSyncSourceKey("target-fit");
      await seedTemplateRevision(db);
      await seedPendingDeliveryRows(
        db,
        target,
        MAX_PENDING - FITTING_PARTS * 2
      );
      for (let index = 0; index < 5; index++) {
        await seedTemplateSession(
          db,
          `${FITTING_SESSION_PREFIX}${index}`,
          `${200 + index}`,
          FITTING_PARTS
        );
      }

      const prepare = db.syncSource.prepareInvocationSyncTarget;
      assert.ok(prepare);
      await prepare(target, AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY, 10);

      const afterPass = await countPending(db, target);
      assert.equal(
        afterPass,
        MAX_PENDING,
        "the pass must fill the queue to its ceiling and stop, not cross it"
      );
      assert.equal(
        await countPromotedSessions(db, target, FITTING_SESSION_PREFIX),
        2,
        "exactly the two generations that fit may be admitted"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("ISS-7980: an empty post-budget selection is a no-op instead of advancing an absent session", async () => {
    const dir = await makeInvocationSyncDir("aci-empty-budget-");
    const db = await openDb(dir);
    try {
      const target = buildAgentComponentInvocationSyncSourceKey(
        "target-empty-budget"
      );
      const deferredSessionId = "zz-budget-deferred";
      await seedTemplateRevision(db);
      await seedPendingDeliveryRows(db, target, MAX_PENDING - 10);
      await seedTemplateSession(db, deferredSessionId, "7980", 11);

      const prepare = db.syncSource.prepareInvocationSyncTarget;
      assert.ok(prepare);
      await assert.doesNotReject(() =>
        prepare(target, AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY, 10)
      );

      assert.equal(
        await countPending(db, target),
        MAX_PENDING - 10,
        "a candidate that does not fit the remaining budget must add no rows"
      );
      assert.equal(
        await countPendingForSession(db, target, deferredSessionId),
        0,
        "the deferred candidate must remain only in the template queue"
      );
      const targetCursors = await db.prisma.client.$queryRawUnsafe<
        { external_session_id: string }[]
      >(
        `SELECT external_session_id
           FROM agent_component_invocation_sync_cursors
          WHERE source_key = $1`,
        target
      );
      assert.deepEqual(
        targetCursors,
        [],
        "an empty admission must not advance either the session or backfill cursor"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("promotion still admits a single generation larger than the whole ceiling", async () => {
    const dir = await makeInvocationSyncDir("aci-huge-");
    const db = await openDb(dir);
    try {
      const target = buildAgentComponentInvocationSyncSourceKey("target-huge");
      await seedTemplateRevision(db);
      await seedTemplateSession(db, "huge-solo", "100", MAX_PENDING + 25);
      await seedTemplateSession(db, "zz-follower", "101", 5);

      const prepare = db.syncSource.prepareInvocationSyncTarget;
      assert.ok(prepare);
      await prepare(target, AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY, 10);

      assert.equal(
        await countPendingForSession(db, target, "huge-solo"),
        MAX_PENDING + 25,
        "an oversized generation must still be promoted rather than stranded"
      );
      assert.equal(
        await countPendingForSession(db, target, "zz-follower"),
        0,
        "it must be promoted ALONE so the overshoot stays bounded by one generation"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("ISS-5789 selectSessionsWithinPartBudget", () => {
  test("admits the prefix that fits the remaining budget", () => {
    assert.deepEqual(
      selectSessionsWithinPartBudget(
        ["a", "b", "c"],
        new Map([
          ["a", 3],
          ["b", 4],
          ["c", 1],
        ]),
        7
      ),
      ["a", "b"]
    );
  });

  test("stops at the first candidate that does not fit instead of skipping it", () => {
    assert.deepEqual(
      selectSessionsWithinPartBudget(
        ["a", "b", "c"],
        new Map([
          ["a", 1],
          ["b", 900],
          ["c", 1],
        ]),
        10
      ),
      ["a"]
    );
  });

  test("admits an unpromotable oversized generation alone rather than stranding it", () => {
    assert.deepEqual(
      selectSessionsWithinPartBudget(
        ["a", "b"],
        new Map([
          ["a", MAX_PENDING + 1],
          ["b", 1],
        ]),
        10
      ),
      ["a"]
    );
  });

  test("defers a generation that merely does not fit right now", () => {
    assert.deepEqual(
      selectSessionsWithinPartBudget(["a", "b"], new Map([["a", 50]]), 10),
      []
    );
  });

  test("treats a candidate with no template parts as free", () => {
    assert.deepEqual(
      selectSessionsWithinPartBudget(["a", "b"], new Map([["b", 2]]), 2),
      ["a", "b"]
    );
  });

  test("admits nothing for an empty candidate set", () => {
    assert.deepEqual(selectSessionsWithinPartBudget([], new Map(), 100), []);
  });
});

describe("ISS-5789 selectPromotableInvocationSessions", () => {
  test("drops only the blocked candidates and preserves sweep order", () => {
    assert.deepEqual(
      selectPromotableInvocationSessions(["a", "b", "c", "d"], ["c", "a"]),
      ["b", "d"]
    );
  });

  test("promotes everything when nothing is blocked", () => {
    assert.deepEqual(selectPromotableInvocationSessions(["a", "b"], []), [
      "a",
      "b",
    ]);
  });

  test("promotes nothing when every candidate is blocked", () => {
    assert.deepEqual(
      selectPromotableInvocationSessions(["a", "b"], ["b", "a"]),
      []
    );
  });

  test("ignores a blocked id that is not a candidate this pass", () => {
    assert.deepEqual(selectPromotableInvocationSessions(["a"], ["zzz"]), ["a"]);
  });

  test("returns nothing for an empty candidate set", () => {
    assert.deepEqual(selectPromotableInvocationSessions([], ["a"]), []);
  });
});

const SEEDED_SESSION_PREFIX = "seeded-depth-";

async function seedPendingDeliveryRows(
  db: Db,
  targetSourceKey: string,
  count: number
): Promise<void> {
  const columns = 16;
  await db.prisma.write((client) =>
    client.session.createMany({
      data: Array.from({ length: count }, (_, index) => ({
        id: `${SEEDED_SESSION_PREFIX}${index}`,
        status: SESSION_STATUS.INACTIVE,
      })),
    })
  );
  const tuples: string[] = [];
  const values: unknown[] = [];
  for (let index = 0; index < count; index++) {
    const base = index * columns;
    tuples.push(
      `(${Array.from({ length: columns }, (_, offset) => `$${base + offset + 1}`).join(", ")})`
    );
    values.push(
      targetSourceKey,
      `${SEEDED_SESSION_PREFIX}${index}`,
      `${index}`.padStart(64, "0"),
      0,
      1,
      `${index}`.padStart(64, "f"),
      NOW,
      1,
      1,
      "{}",
      OutboxStatus.Pending,
      0,
      null,
      null,
      NOW,
      NOW
    );
  }
  await db.prisma.write((client) =>
    client.$executeRawUnsafe(
      `INSERT INTO agent_component_invocation_sync_outbox
       (source_key, external_session_id, external_generation_id, part_index,
        part_count, part_hash, source_updated_at, data_revision, source_sequence,
        payload, status, attempt_count, next_attempt_at, last_error, created_at,
        updated_at)
     VALUES ${tuples.join(", ")}`,
      ...values
    )
  );
}

async function countPending(db: Db, targetSourceKey: string): Promise<number> {
  const rows = await db.prisma.client.$queryRawUnsafe<{ total: bigint }[]>(
    `SELECT COUNT(*) AS total
       FROM agent_component_invocation_sync_outbox
      WHERE source_key = $1 AND status = $2`,
    targetSourceKey,
    OutboxStatus.Pending
  );
  return Number(rows[0]?.total ?? 0);
}

async function countPendingForSession(
  db: Db,
  targetSourceKey: string,
  externalSessionId: string
): Promise<number> {
  const rows = await db.prisma.client.$queryRawUnsafe<{ total: bigint }[]>(
    `SELECT COUNT(*) AS total
       FROM agent_component_invocation_sync_outbox
      WHERE source_key = $1 AND status = $2 AND external_session_id = $3`,
    targetSourceKey,
    OutboxStatus.Pending,
    externalSessionId
  );
  return Number(rows[0]?.total ?? 0);
}

function readPendingSince(
  db: Db,
  sourceKey: string,
  externalSessionId: string
): Promise<(string | null)[]> {
  return db.prisma.client
    .$queryRawUnsafe<{ pending_since: string | null }[]>(
      `SELECT pending_since
         FROM agent_component_invocation_sync_outbox
        WHERE source_key = $1 AND external_session_id = $2
        ORDER BY part_index ASC`,
      sourceKey,
      externalSessionId
    )
    .then((rows) => rows.map((row) => row.pending_since));
}

const BLOCKED_PAGE_SESSIONS = 10;
const BLOCKED_SESSION_PREFIX = "blocked-";
const HEALTHY_SESSION_ID = "zz-healthy";
const OVERSIZED_GENERATIONS = 10;
const OVERSIZED_GENERATION_PARTS = 1000;
const OVERSIZED_SESSION_PREFIX = "huge-";
const FITTING_PARTS = 60;
const FITTING_SESSION_PREFIX = "fits-";

async function countPromotedSessions(
  db: Db,
  targetSourceKey: string,
  prefix: string
): Promise<number> {
  const rows = await db.prisma.client.$queryRawUnsafe<{ total: bigint }[]>(
    `SELECT COUNT(DISTINCT external_session_id) AS total
       FROM agent_component_invocation_sync_outbox
      WHERE source_key = $1 AND external_session_id LIKE $2`,
    targetSourceKey,
    `${prefix}%`
  );
  return Number(rows[0]?.total ?? 0);
}

function seedTemplateRevision(db: Db): Promise<void> {
  return seedCursor(
    db,
    AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
    AGENT_COMPONENT_INVOCATION_SYNC_STATE_SESSION_ID,
    "1",
    1
  );
}

async function seedTemplateSession(
  db: Db,
  externalSessionId: string,
  generation: string,
  partCount: number
): Promise<void> {
  await seedCursor(
    db,
    AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
    externalSessionId,
    generation,
    2
  );
  await seedDeliveryRows(
    db,
    AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
    externalSessionId,
    generation,
    partCount
  );
}

async function seedDeliveryRows(
  db: Db,
  sourceKey: string,
  externalSessionId: string,
  generation: string,
  partCount: number
): Promise<void> {
  await db.prisma.write((client) =>
    client.session.upsert({
      where: { id: externalSessionId },
      create: { id: externalSessionId, status: SESSION_STATUS.INACTIVE },
      update: {},
    })
  );
  const columns = 16;
  for (let offset = 0; offset < partCount; offset += 250) {
    const size = Math.min(250, partCount - offset);
    const tuples: string[] = [];
    const values: unknown[] = [];
    for (let index = 0; index < size; index++) {
      const base = index * columns;
      tuples.push(
        `(${Array.from({ length: columns }, (_, column) => `$${base + column + 1}`).join(", ")})`
      );
      values.push(
        sourceKey,
        externalSessionId,
        generation.padStart(64, "0"),
        offset + index,
        partCount,
        `${externalSessionId}-${offset + index}`.padStart(64, "f").slice(-64),
        NOW,
        1,
        1,
        "{}",
        OutboxStatus.Pending,
        0,
        null,
        null,
        NOW,
        NOW
      );
    }
    await db.prisma.write((client) =>
      client.$executeRawUnsafe(
        `INSERT INTO agent_component_invocation_sync_outbox
         (source_key, external_session_id, external_generation_id, part_index,
          part_count, part_hash, source_updated_at, data_revision,
          source_sequence, payload, status, attempt_count, next_attempt_at,
          last_error, created_at, updated_at)
       VALUES ${tuples.join(", ")}`,
        ...values
      )
    );
  }
}

async function seedCursor(
  db: Db,
  sourceKey: string,
  externalSessionId: string,
  generation: string,
  sourceSequence: number
): Promise<void> {
  await db.prisma.write((client) =>
    client.$executeRawUnsafe(
      `INSERT INTO agent_component_invocation_sync_cursors
         (source_key, external_session_id, external_generation_id,
          source_sequence, updated_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (source_key, external_session_id) DO UPDATE SET
         external_generation_id = excluded.external_generation_id,
         source_sequence = excluded.source_sequence,
         updated_at = excluded.updated_at`,
      sourceKey,
      externalSessionId,
      generation.padStart(64, "0"),
      sourceSequence,
      NOW
    )
  );
}
