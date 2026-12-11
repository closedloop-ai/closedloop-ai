/**
 * ISS-13964 (PLN-2267 T-2.11 race suite, AC-019, AC-020): the drain resolves
 * marks from committed data and never waits on a writer. Connections L (a
 * linker), W (a writer) and D (the drain), with explicit barriers.
 *
 * The ISS-14066 case is a writer whose transaction id is taken after the
 * linker's: under ISS-13638's in-trigger fan-out, W's trigger mapped session S
 * to the Branches its statement saw, which could not include L's uncommitted
 * link, so a Branch L linked could be recomputed before W committed and never
 * again. Here W marks S itself and the drain resolves S after W commits.
 *
 * The same two orders with W advancing S's `last_activity_at`, an input of
 * `last_activity` (PLN-2267 T-6.5).
 *
 * Also the cost of a claim.
 */
import { BranchParticipationKind } from "@repo/api/src/types/branch";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-artifact-link";
import { Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { Client } from "pg";
import { afterEach, describe, expect, it } from "vitest";
import { readSessionLinkFactsParity } from "@/__tests__/support/stored-values/derived-branch-oracle/session-link-facts";
import { drainUntilQuiescent } from "@/__tests__/support/stored-values/drain-until-quiescent";
import {
  createBranches,
  createSession,
  linkWrote,
  seedWorld,
  type World,
} from "@/__tests__/support/stored-values/session-link-facts.test-fixtures";
import { untilStatementWaitsOnLock } from "@/__tests__/support/stored-values/statement-lock-wait";
import { readStoredRows } from "@/__tests__/support/stored-values/stored-value-contract";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import {
  explainAnalyzeIndexPathsAfter,
  relationScans,
} from "@/__tests__/utils/explain-plan";
import { sessionLinkFactsStoredValue } from "@/app/branches/stored-values/branch-session-link-facts";
import { lastActivityStoredValue } from "@/app/branches/stored-values/last-activity";
import { drainStoredValues } from "@/app/stored-values/drain";
import {
  claimableQueueRowsSql,
  STORED_VALUE_CLAIM_WINDOW_BATCHES,
  storedValueDrainTestHooks,
} from "@/app/stored-values/drain-batch";
import { STORED_VALUES } from "@/app/stored-values/registry";

const DATABASE_URL = keys().DATABASE_URL;
const organizations = createCommittedTestOrganizationTracker();
const openClients: Client[] = [];
const MAX_DIRTY_SEQ = "9223372036854775807";
const VALUES_A_LINK_MARKS = STORED_VALUES.filter((value) =>
  value.inputs.some((input) => input.table === "artifact_links")
).length;

const ADVANCED_AT = new Date("2026-11-05T09:00:00.000Z");

type Scene = {
  world: World;

  session: string;

  canonical: string;
  b1: string;
  b2: string;
};

async function seedScene(): Promise<Scene> {
  const world = await seedWorld(organizations);
  const [b1 = "", b2 = ""] = await createBranches(world, 2);
  const session = await createSession(world);
  const canonical = await createSession(world);
  await linkWrote(world, [session], b1);
  await linkWrote(world, [canonical], b2);
  await drainUntilQuiescent();
  return { world, session, canonical, b1, b2 };
}

async function connect(): Promise<Client> {
  const client = new Client({ connectionString: DATABASE_URL });
  await client.connect();
  openClients.push(client);
  return client;
}

async function openLinker(
  scene: Scene
): Promise<{ client: Client; xid: bigint }> {
  const client = await connect();
  await client.query("BEGIN");
  const xid = await takeXid(client);
  await client.query(
    `INSERT INTO artifact_links (id, organization_id, source_id, target_id, link_type, metadata, branch_participation)
     VALUES (gen_random_uuid(), $1, $2, $3, 'RELATES_TO', $4, $5)`,
    [
      scene.world.organizationId,
      scene.session,
      scene.b2,
      { linkKind: SessionArtifactLinkKind.SessionBranch },
      BranchParticipationKind.Wrote,
    ]
  );
  return { client, xid };
}

async function openWriter(
  scene: Scene
): Promise<{ client: Client; xid: bigint }> {
  const client = await connect();
  await client.query("BEGIN");
  const xid = await takeXid(client);
  await client.query(
    "UPDATE session_detail SET canonical_copy_id = $1 WHERE artifact_id = $2",
    [scene.canonical, scene.session]
  );
  return { client, xid };
}

async function openActivityWriter(
  scene: Scene
): Promise<{ client: Client; xid: bigint }> {
  const client = await connect();
  await client.query("BEGIN");
  const xid = await takeXid(client);
  await client.query(
    "UPDATE session_detail SET last_activity_at = $1::timestamp WHERE artifact_id = $2",
    [ADVANCED_AT.toISOString().replace("Z", ""), scene.session]
  );
  return { client, xid };
}

async function lastActivityAfterDrain(scene: Scene): Promise<unknown[]> {
  await drainUntilQuiescent();
  const stored = await readStoredRows(
    [scene.world.organizationId],
    lastActivityStoredValue
  );
  return [scene.b1, scene.b2].map((branch) => stored.get(branch)?.[0]);
}

async function takeXid(client: Client): Promise<bigint> {
  const result = await client.query<{ xid: string }>(
    "SELECT txid_current()::text AS xid"
  );
  return BigInt(result.rows[0]?.xid ?? "0");
}

function drainOnce() {
  return drainStoredValues({
    budgetMs: 60_000,
  });
}

async function unsettledAfterDrain(scene: Scene) {
  await drainUntilQuiescent();
  const facts = await withDb((db) =>
    readSessionLinkFactsParity(db, scene.world.organizationId)
  );
  const [left] = await withDb((db) =>
    db.$queryRaw<{ marks: number; queued: number }[]>(Prisma.sql`
      SELECT
        (SELECT count(*)::int FROM stored_value_marks
          WHERE organization_id = ${scene.world.organizationId}::uuid) AS marks,
        (SELECT count(*)::int FROM stored_value_queue
          WHERE organization_id = ${scene.world.organizationId}::uuid) AS queued
    `)
  );
  return {
    mismatched: facts.stored.filter(
      (row, index) =>
        JSON.stringify(row) !== JSON.stringify(facts.oracle[index])
    ),
    ...left,
  };
}

const SETTLED = { mismatched: [], marks: 0, queued: 0 };

async function queuedTargets(scene: Scene): Promise<string[]> {
  const rows = await withDb((db) =>
    db.$queryRaw<{ target: string }[]>(Prisma.sql`
      SELECT DISTINCT target_key AS target FROM stored_value_queue
      WHERE organization_id = ${scene.world.organizationId}::uuid
    `)
  );
  return rows.map((row) => row.target);
}

describe.skipIf(!DATABASE_URL)("ISS-13964 stored-value drain races", () => {
  afterEach(async () => {
    storedValueDrainTestHooks.beforeBatchCommit = undefined;
    for (const client of openClients.splice(0)) {
      await client.query("ROLLBACK").catch(() => undefined);
      await client.end();
    }
    await organizations.cleanup();
  });

  it("converges when W commits while L is open and D passes before L commits", async () => {
    const scene = await seedScene();
    const linker = await openLinker(scene);
    const writer = await openWriter(scene);
    expect(writer.xid > linker.xid).toBe(true);
    await writer.client.query("COMMIT");

    await drainOnce();
    expect(await queuedTargets(scene)).not.toContain(scene.b1);
    await linker.client.query("COMMIT");
    expect(await unsettledAfterDrain(scene)).toEqual(SETTLED);
  });

  it("converges when W, whose xid follows L's, commits after L and after D's pass (ISS-14066)", async () => {
    const scene = await seedScene();
    const linker = await openLinker(scene);
    const writer = await openWriter(scene);
    expect(writer.xid > linker.xid).toBe(true);
    await linker.client.query("COMMIT");

    await drainOnce();
    await writer.client.query("COMMIT");
    expect(await unsettledAfterDrain(scene)).toEqual(SETTLED);
  });

  it("settles both Branches to W's last activity when W commits while L is open and D passes before L commits", async () => {
    const scene = await seedScene();
    const linker = await openLinker(scene);
    const writer = await openActivityWriter(scene);
    expect(writer.xid > linker.xid).toBe(true);
    await writer.client.query("COMMIT");
    await drainOnce();
    await linker.client.query("COMMIT");
    expect(await lastActivityAfterDrain(scene)).toEqual([
      ADVANCED_AT,
      ADVANCED_AT,
    ]);
  });

  it("settles both Branches to W's last activity when W, whose xid follows L's, commits after L and after D's pass", async () => {
    const scene = await seedScene();
    const linker = await openLinker(scene);
    const writer = await openActivityWriter(scene);
    expect(writer.xid > linker.xid).toBe(true);
    await linker.client.query("COMMIT");

    await drainOnce();
    await writer.client.query("COMMIT");
    expect(await lastActivityAfterDrain(scene)).toEqual([
      ADVANCED_AT,
      ADVANCED_AT,
    ]);
  });

  it("converges when L commits between D's resolution and D's batch commit", async () => {
    const scene = await seedScene();
    const linker = await openLinker(scene);
    const writer = await openWriter(scene);
    await writer.client.query("COMMIT");
    storedValueDrainTestHooks.beforeBatchCommit = async () => {
      storedValueDrainTestHooks.beforeBatchCommit = undefined;
      await linker.client.query("COMMIT");
    };
    await drainOnce();
    expect(await unsettledAfterDrain(scene)).toEqual(SETTLED);
  });

  it("converges when L rolls back", async () => {
    const scene = await seedScene();
    const linker = await openLinker(scene);
    const writer = await openWriter(scene);
    await writer.client.query("COMMIT");
    await drainOnce();
    await linker.client.query("ROLLBACK");
    expect(await unsettledAfterDrain(scene)).toEqual(SETTLED);
  });

  it("converges under two concurrent drains", async () => {
    const scene = await seedScene();
    const more = await createBranches(scene.world, 6);
    for (const branch of more) {
      await linkWrote(scene.world, [await createSession(scene.world)], branch);
    }
    const writer = await openWriter(scene);
    await writer.client.query("COMMIT");
    await Promise.all([drainOnce(), drainOnce()]);
    expect(await unsettledAfterDrain(scene)).toEqual(SETTLED);
  });

  it("lets a second drain claim past the rows a first drain's batch holds", async () => {
    const scene = await seedScene();
    const branches = [
      scene.b1,
      scene.b2,
      ...(await createBranches(scene.world, 2)),
    ];
    await drainUntilQuiescent();
    for (const branch of branches) {
      await linkWrote(scene.world, [await createSession(scene.world)], branch);
    }
    const batchSize = sessionLinkFactsStoredValue.batchSize;

    sessionLinkFactsStoredValue.batchSize = 2;
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reached: () => void = () => undefined;
    const paused = new Promise<void>((resolve) => {
      reached = resolve;
    });
    storedValueDrainTestHooks.beforeBatchCommit = async () => {
      storedValueDrainTestHooks.beforeBatchCommit = undefined;
      reached();
      await held;
    };
    try {
      const first = drainOnce();
      await paused;
      const second = await drainOnce();
      expect(second.targetsRecomputed).toBeGreaterThanOrEqual(
        branches.length - 1
      );
      expect(await queuedTargets(scene)).toHaveLength(1);
      release();
      await first;
    } finally {
      release();
      sessionLinkFactsStoredValue.batchSize = batchSize;
    }
    expect(await unsettledAfterDrain(scene)).toEqual(SETTLED);
  });

  it("skips a target row another transaction holds, without waiting, and settles once it is released", async () => {
    const scene = await seedScene();
    const holder = await connect();
    await holder.query("BEGIN");
    await holder.query(
      "SELECT 1 FROM branch_detail WHERE artifact_id = $1 FOR NO KEY UPDATE",
      [scene.b1]
    );
    await linkWrote(scene.world, [await createSession(scene.world)], scene.b1);
    const summary = await drainOnce();

    expect(summary.targetsSkipped).toBe(VALUES_A_LINK_MARKS);
    expect(await queuedTargets(scene)).toEqual([scene.b1]);
    await holder.query("COMMIT");
    expect(await unsettledAfterDrain(scene)).toEqual(SETTLED);
  });

  it("reads no more than the head window for a claim, however many rows are due", async () => {
    const value = sessionLinkFactsStoredValue;
    const headWindow = value.batchSize * STORED_VALUE_CLAIM_WINDOW_BATCHES;
    const plan = await explainAnalyzeIndexPathsAfter(
      [
        Prisma.sql`
          INSERT INTO stored_value_queue (value_key, target_key, organization_id, priority, dirty_seq)
          SELECT ${value.key}, gen_random_uuid()::text, gen_random_uuid(), 0, nextval('stored_value_dirty_seq')
          FROM generate_series(1, ${headWindow * 3}::int)
        `,
        Prisma.sql`ANALYZE stored_value_queue`,
      ],
      claimableQueueRowsSql({
        value,
        watermark: MAX_DIRTY_SEQ,
        excluded: [],
        perOrganization: Math.ceil(value.batchSize / 2),
      })
    );

    const rowsRead = relationScans(plan, "stored_value_queue").map(
      (scan) => (scan["Actual Rows"] ?? 0) * (scan["Actual Loops"] ?? 0)
    );
    expect(rowsRead.length).toBeGreaterThan(0);
    expect(Math.max(...rowsRead)).toBeLessThanOrEqual(headWindow);
    expect(Math.max(...rowsRead)).toBeGreaterThanOrEqual(value.batchSize);
  });

  it("never lets an older recompute overwrite a newer one", async () => {
    const scene = await seedScene();
    await linkWrote(scene.world, [await createSession(scene.world)], scene.b1);
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reached: () => void = () => undefined;
    const paused = new Promise<void>((resolve) => {
      reached = resolve;
    });
    storedValueDrainTestHooks.beforeBatchCommit = async () => {
      storedValueDrainTestHooks.beforeBatchCommit = undefined;
      reached();
      await held;
    };

    const first = drainOnce();
    await paused;
    await linkWrote(scene.world, [await createSession(scene.world)], scene.b1);

    const second = drainOnce();

    await untilStatementWaitsOnLock("FROM stored_value_marks", second);
    release();
    await Promise.all([first, second]);
    expect(await unsettledAfterDrain(scene)).toEqual(SETTLED);
  });
});
