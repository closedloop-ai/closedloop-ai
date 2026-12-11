import assert from "node:assert/strict";
import { MAX_SYNCED_COMPONENT_USAGE as USAGE_CAP } from "@repo/api/src/types/agent-session";
import { test } from "vitest";
import { startBootMaintenance } from "../src/main/database/boot-maintenance.js";
import {
  componentUsageResyncChunkSelectSql,
  requeueTruncatedComponentUsage,
} from "../src/main/database/component-usage-resync-heal.js";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import type { OpenTestPrisma } from "./prisma-test-utils.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const SEEDED_UPDATED_AT = "2026-06-01T00:00:00.000Z";
const FUTURE_UPDATED_AT = "2099-01-01T00:00:00.000Z";

const TRUNCATED_SESSION = "s-truncated";
const SECOND_TRUNCATED_SESSION = "s-truncated-2";
const COMPLETE_SESSION = "s-complete";
const EXTRA_TRUNCATED_SESSIONS = ["s-truncated-3", "s-truncated-4"];

const TRUNCATED_ROWS = USAGE_CAP + 1;
const COMPLETE_ROWS = 3;

type Store = OpenTestPrisma["db"];

async function seedSession(
  store: Store,
  id: string,
  usageRows: number
): Promise<void> {
  await store.query(
    "INSERT INTO sessions (id, status, updated_at, last_activity_at) VALUES ($1, 'inactive', $2, $2)",
    [id, SEEDED_UPDATED_AT]
  );
  const values: string[] = [];
  const params: string[] = [id];
  for (let index = 0; index < usageRows; index += 1) {
    values.push(`($1, 'skill', $${index + 2}, '')`);
    params.push(`component-${index}`);
  }
  await store.query(
    `INSERT INTO agent_component_session_usage (session_id, component_kind, component_key, git_branch) VALUES ${values.join(", ")}`,
    params
  );
}

async function updatedAt(store: Store, id: string): Promise<string | null> {
  const result = await store.query<{ updated_at: string | null }>(
    "SELECT updated_at FROM sessions WHERE id = $1",
    [id]
  );
  return result.rows[0]?.updated_at ?? null;
}

async function markers(
  store: Store
): Promise<{ session_id: string; usage_rows: number }[]> {
  const result = await store.query<{ session_id: string; usage_rows: number }>(
    "SELECT session_id, usage_rows FROM component_usage_resync_seen ORDER BY session_id",
    []
  );
  return result.rows.map((row) => ({
    session_id: row.session_id,
    usage_rows: Number(row.usage_rows),
  }));
}

async function requeuedAt(store: Store, id: string): Promise<string | null> {
  const result = await store.query<{ requeued_at: string | null }>(
    "SELECT requeued_at FROM component_usage_resync_seen WHERE session_id = $1",
    [id]
  );
  return result.rows[0]?.requeued_at ?? null;
}

function prismaWithMutationBeforeFirstWrite(
  prisma: DesktopPrisma,
  mutate: () => Promise<void>
): DesktopPrisma {
  let pending = true;
  return {
    ...prisma,
    write: async <T>(fn: (client: never) => Promise<T>): Promise<T> => {
      if (pending) {
        pending = false;
        await mutate();
      }
      return await prisma.write(fn as never);
    },
  } as DesktopPrisma;
}

test("ISS-6998: re-queues a truncated session and leaves a complete one alone", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(store, TRUNCATED_SESSION, TRUNCATED_ROWS);
    await seedSession(store, COMPLETE_SESSION, COMPLETE_ROWS);

    const result = await requeueTruncatedComponentUsage(
      prisma,
      () => undefined
    );

    assert.equal(result.requeued, 1, "exactly the truncated session re-queued");
    assert.equal(result.unusableCounts, 0);

    const bumped = await updatedAt(store, TRUNCATED_SESSION);
    assert.notEqual(
      bumped,
      SEEDED_UPDATED_AT,
      "the truncated session is bumped past the cursor, which IS the re-queue"
    );
    assert.ok(bumped !== null && bumped > SEEDED_UPDATED_AT);

    assert.equal(
      await updatedAt(store, COMPLETE_SESSION),
      SEEDED_UPDATED_AT,
      "a session whose usage always fitted the cap is never re-queued"
    );

    assert.deepEqual(
      await markers(store),
      [{ session_id: TRUNCATED_SESSION, usage_rows: TRUNCATED_ROWS }],
      "only the re-queued session is marked, carrying the count that selected it"
    );
  } finally {
    await close();
  }
});

test("ISS-6998: a second run is a no-op — the pass cannot churn the sync cursor", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(store, TRUNCATED_SESSION, TRUNCATED_ROWS);
    await seedSession(store, SECOND_TRUNCATED_SESSION, TRUNCATED_ROWS);

    const first = await requeueTruncatedComponentUsage(prisma, () => undefined);
    assert.equal(first.requeued, 2, "both truncated sessions re-queued once");
    const afterFirst = await Promise.all([
      updatedAt(store, TRUNCATED_SESSION),
      updatedAt(store, SECOND_TRUNCATED_SESSION),
    ]);
    const markersAfterFirst = await markers(store);
    assert.equal(markersAfterFirst.length, 2);

    const second = await requeueTruncatedComponentUsage(
      prisma,
      () => undefined
    );

    assert.equal(
      second.requeued,
      0,
      "the second run re-queues nothing: no boot after the first pays for this repair"
    );
    assert.deepEqual(
      await Promise.all([
        updatedAt(store, TRUNCATED_SESSION),
        updatedAt(store, SECOND_TRUNCATED_SESSION),
      ]),
      afterFirst,
      "no session's updated_at moved, so the durable cursor is not churned"
    );
    assert.deepEqual(
      await markers(store),
      markersAfterFirst,
      "and no duplicate or restamped marker was written"
    );
  } finally {
    await close();
  }
});

test("ISS-6998: the durable marker is what stops the re-queue, not the predicate", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(store, TRUNCATED_SESSION, TRUNCATED_ROWS);
    await requeueTruncatedComponentUsage(prisma, () => undefined);
    const afterFirst = await updatedAt(store, TRUNCATED_SESSION);
    assert.equal((await markers(store)).length, 1);

    await store.query("DELETE FROM component_usage_resync_seen", []);

    const rerun = await requeueTruncatedComponentUsage(prisma, () => undefined);

    assert.equal(
      rerun.requeued,
      1,
      "without its marker the session is selected again — the marker is load-bearing"
    );
    assert.notEqual(
      await updatedAt(store, TRUNCATED_SESSION),
      afterFirst,
      "and it is bumped again, which is the churn the marker exists to prevent"
    );
  } finally {
    await close();
  }
});

test("ISS-6998: a session bumped inside the discovery->write window is neither re-queued nor marked", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(store, TRUNCATED_SESSION, TRUNCATED_ROWS);
    await seedSession(store, SECOND_TRUNCATED_SESSION, TRUNCATED_ROWS);

    const wrapped = prismaWithMutationBeforeFirstWrite(prisma, async () => {
      await store.query("UPDATE sessions SET updated_at = $1 WHERE id = $2", [
        FUTURE_UPDATED_AT,
        SECOND_TRUNCATED_SESSION,
      ]);
    });

    const result = await requeueTruncatedComponentUsage(
      wrapped,
      () => undefined
    );

    assert.equal(
      result.requeued,
      1,
      "the count is derived from what the write actually changed, not from the ids discovery proposed"
    );
    assert.equal(
      await updatedAt(store, SECOND_TRUNCATED_SESSION),
      FUTURE_UPDATED_AT,
      "the live writer's newer stamp survives the pass"
    );
    assert.deepEqual(
      await markers(store),
      [{ session_id: TRUNCATED_SESSION, usage_rows: TRUNCATED_ROWS }],
      "the skipped session is left unmarked, so a later boot can still re-queue it"
    );

    await store.query("UPDATE sessions SET updated_at = $1 WHERE id = $2", [
      SEEDED_UPDATED_AT,
      SECOND_TRUNCATED_SESSION,
    ]);
    const later = await requeueTruncatedComponentUsage(prisma, () => undefined);
    assert.equal(
      later.requeued,
      1,
      "the skipped session heals on a later boot"
    );
    assert.equal((await markers(store)).length, 2);
  } finally {
    await close();
  }
});

test("ISS-6998: the pass drains every chunk, and converges across chunk boundaries", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(store, TRUNCATED_SESSION, TRUNCATED_ROWS);
    await seedSession(store, SECOND_TRUNCATED_SESSION, TRUNCATED_ROWS);
    await seedSession(store, COMPLETE_SESSION, COMPLETE_ROWS);

    const first = await requeueTruncatedComponentUsage(
      prisma,
      () => undefined,
      1
    );
    assert.equal(first.requeued, 2, "both truncated sessions drained");
    assert.equal((await markers(store)).length, 2);

    const second = await requeueTruncatedComponentUsage(
      prisma,
      () => undefined,
      1
    );
    assert.equal(
      second.requeued,
      0,
      "chunked drains converge exactly as the single-chunk run does"
    );
    assert.equal(
      await updatedAt(store, COMPLETE_SESSION),
      SEEDED_UPDATED_AT,
      "and the complete session was never touched by either run"
    );
  } finally {
    await close();
  }
});

test("ISS-6998: a store-wide write failure gives up after the cap, not after the corpus", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(store, TRUNCATED_SESSION, TRUNCATED_ROWS);
    await seedSession(store, SECOND_TRUNCATED_SESSION, TRUNCATED_ROWS);
    for (const id of EXTRA_TRUNCATED_SESSIONS) {
      await seedSession(store, id, TRUNCATED_ROWS);
    }
    const logged: string[] = [];
    let writeAttempts = 0;
    const failing = {
      ...prisma,
      write: <T>(_fn: (client: never) => Promise<T>): Promise<T> => {
        writeAttempts += 1;
        return Promise.reject(new Error("store is locked"));
      },
    } as DesktopPrisma;

    const result = await requeueTruncatedComponentUsage(
      failing,
      (m) => {
        logged.push(m);
      },
      1
    );

    assert.equal(result.requeued, 0, "nothing was re-queued");
    assert.equal(
      writeAttempts,
      3,
      "the pass stopped after MAX_CONSECUTIVE_FAILED_CHUNKS, not after the candidate list"
    );
    assert.ok(
      writeAttempts < 2 + EXTRA_TRUNCATED_SESSIONS.length,
      "it gave up with candidates still unvisited, so the cap bound it rather than exhaustion"
    );
    assert.ok(
      logged.every((m) => m.includes("re-queue failed")),
      "each failure is reported rather than absorbed"
    );
    assert.deepEqual(
      await markers(store),
      [],
      "a chunk whose write failed is never marked, so a later boot retries it"
    );
    assert.equal(
      await updatedAt(store, TRUNCATED_SESSION),
      SEEDED_UPDATED_AT,
      "and no session was bumped"
    );
  } finally {
    await close();
  }
});

test("ISS-6998: a candidate whose count cannot be believed is reported, not marked", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(store, TRUNCATED_SESSION, TRUNCATED_ROWS);
    await seedSession(store, SECOND_TRUNCATED_SESSION, TRUNCATED_ROWS);
    const logged: string[] = [];
    const corrupting = {
      ...prisma,
      read: <T>(fn: (client: never) => Promise<T>): Promise<T> =>
        prisma.read((reader) =>
          fn({
            ...reader,
            $queryRawUnsafe: async (sql: string, ...params: unknown[]) => {
              const rows = await reader.$queryRawUnsafe(sql, ...params);
              if (!Array.isArray(rows)) {
                return rows;
              }
              return rows.map((row: Record<string, unknown>) =>
                row.id === SECOND_TRUNCATED_SESSION && "usage_rows" in row
                  ? { ...row, usage_rows: -1 }
                  : row
              );
            },
          } as never)
        ),
    } as unknown as DesktopPrisma;

    const result = await requeueTruncatedComponentUsage(corrupting, (m) => {
      logged.push(m);
    });

    assert.equal(result.unusableCounts, 1, "the bad count is counted as such");
    assert.ok(
      logged.some(
        (m) => m.includes(SECOND_TRUNCATED_SESSION) && m.includes("unusable")
      ),
      "and reported, naming the session, rather than absorbed"
    );
    assert.equal(
      result.requeued,
      1,
      "the believable candidate is still healed"
    );
    assert.deepEqual(
      await markers(store),
      [{ session_id: TRUNCATED_SESSION, usage_rows: TRUNCATED_ROWS }],
      "the unbelievable one is left unmarked for a later boot"
    );
    assert.equal(
      await updatedAt(store, SECOND_TRUNCATED_SESSION),
      SEEDED_UPDATED_AT,
      "and unbumped — a count that cannot be believed never becomes a re-queue"
    );
  } finally {
    await close();
  }
});

test("ISS-6998: the boot-maintenance chain runs the re-queue pass", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(store, TRUNCATED_SESSION, TRUNCATED_ROWS);
    await seedSession(store, COMPLETE_SESSION, COMPLETE_ROWS);
    for (const id of [TRUNCATED_SESSION, COMPLETE_SESSION]) {
      await store.query(
        "INSERT INTO session_analytics (session_id, started_at, updated_at) VALUES ($1, $2, $2)",
        [id, SEEDED_UPDATED_AT]
      );
    }

    await startBootMaintenance(prisma, () => undefined);

    assert.deepEqual(
      await markers(store),
      [{ session_id: TRUNCATED_SESSION, usage_rows: TRUNCATED_ROWS }],
      "the boot chain ran the pass: the truncated session is marked as asked-for"
    );
    assert.equal(
      await updatedAt(store, TRUNCATED_SESSION),
      await requeuedAt(store, TRUNCATED_SESSION),
      "and re-queued on the same watermark the pass recorded, so the bump is this pass's"
    );
    assert.equal(
      await updatedAt(store, COMPLETE_SESSION),
      SEEDED_UPDATED_AT,
      "a session that always fitted the cap is untouched by the chain"
    );
  } finally {
    await close();
  }
});

test("ISS-7701: a session raced past the bound is still discovered on a later boot", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(store, TRUNCATED_SESSION, TRUNCATED_ROWS);
    await seedSession(store, SECOND_TRUNCATED_SESSION, TRUNCATED_ROWS);

    const wrapped = prismaWithMutationBeforeFirstWrite(prisma, async () => {
      await store.query("UPDATE sessions SET updated_at = $1 WHERE id = $2", [
        FUTURE_UPDATED_AT,
        SECOND_TRUNCATED_SESSION,
      ]);
    });
    const raced = await requeueTruncatedComponentUsage(
      wrapped,
      () => undefined
    );

    assert.equal(raced.requeued, 1, "only the unraced session was re-queued");
    assert.deepEqual(
      await markers(store),
      [{ session_id: TRUNCATED_SESSION, usage_rows: TRUNCATED_ROWS }],
      "the raced session is left unmarked — the run ended empty while it was still unhealed"
    );

    await store.query("UPDATE sessions SET updated_at = $1 WHERE id = $2", [
      SEEDED_UPDATED_AT,
      SECOND_TRUNCATED_SESSION,
    ]);

    const rediscovered = await store.query<{ id: string }>(
      componentUsageResyncChunkSelectSql(false),
      [USAGE_CAP, FUTURE_UPDATED_AT, 25]
    );
    assert.deepEqual(
      rediscovered.rows.map((row) => row.id),
      [SECOND_TRUNCATED_SESSION],
      "discovery re-selects exactly the session the race left behind"
    );

    const later = await requeueTruncatedComponentUsage(prisma, () => undefined);
    assert.equal(
      later.requeued,
      1,
      "the raced session heals on the later boot"
    );
    assert.equal((await markers(store)).length, 2);
  } finally {
    await close();
  }
});

test("ISS-7701: a session rebuilt over the cap after a completed pass is still healed", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(store, COMPLETE_SESSION, COMPLETE_ROWS);

    const settled = await requeueTruncatedComponentUsage(
      prisma,
      () => undefined
    );
    assert.equal(settled.requeued, 0, "nothing to heal — the pass is complete");
    assert.deepEqual(await markers(store), [], "and it recorded no claim");
    const beforeRebuild = await updatedAt(store, COMPLETE_SESSION);

    await store.query(
      "DELETE FROM agent_component_session_usage WHERE session_id = $1",
      [COMPLETE_SESSION]
    );
    const values: string[] = [];
    const params: string[] = [COMPLETE_SESSION];
    for (let index = 0; index < TRUNCATED_ROWS; index += 1) {
      values.push(`($1, 'skill', $${index + 2}, '')`);
      params.push(`rebuilt-${index}`);
    }
    await store.query(
      `INSERT INTO agent_component_session_usage (session_id, component_kind, component_key, git_branch) VALUES ${values.join(", ")}`,
      params
    );
    assert.equal(
      await updatedAt(store, COMPLETE_SESSION),
      beforeRebuild,
      "the rebuild left no trace on `sessions` for a cutoff to key on"
    );

    const afterRebuild = await requeueTruncatedComponentUsage(
      prisma,
      () => undefined
    );

    assert.equal(
      afterRebuild.requeued,
      1,
      "the newly over-cap session is re-queued by the later boot"
    );
    assert.deepEqual(await markers(store), [
      { session_id: COMPLETE_SESSION, usage_rows: TRUNCATED_ROWS },
    ]);
  } finally {
    await close();
  }
});
