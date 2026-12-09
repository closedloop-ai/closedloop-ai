import assert from "node:assert/strict";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { test } from "vitest";
import { type OpenTestPrisma, openTestPrisma } from "./prisma-test-utils.js";
import { maintenanceFacadeFor, NOW } from "./session-sweep-fixtures.js";

type Store = OpenTestPrisma["db"];

const CURRENT_REVISION = 42;

async function seedSession(
  store: Store,
  id: string,
  status: string,
  dataRevision: number,
  lastActivityAt: string = NOW
): Promise<void> {
  await store.query(
    "INSERT INTO sessions (id, status, updated_at, last_activity_at, data_revision) VALUES ($1, $2, $3, $4, $5)",
    [id, status, NOW, lastActivityAt, dataRevision]
  );
}

async function countAgentComponentInvocations(store: Store): Promise<number> {
  const result = await store.query<{ n: number }>(
    "SELECT COUNT(*) AS n FROM agent_component_invocations"
  );
  return Number(result.rows[0]?.n ?? 0);
}

function writeCountingPrisma(prisma: OpenTestPrisma["prisma"]): {
  spied: OpenTestPrisma["prisma"];
  writes: () => number;
} {
  let writes = 0;
  const spied = Object.create(
    Object.getPrototypeOf(prisma) as object
  ) as OpenTestPrisma["prisma"];
  Object.assign(spied, prisma, {
    write: (...args: Parameters<OpenTestPrisma["prisma"]["write"]>) => {
      writes += 1;
      return prisma.write(...args);
    },
  });
  return { spied, writes: () => writes };
}

test("ISS-5400: a falsy sessionId short-circuits BEFORE the write transaction opens", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(store, "s1", SESSION_STATUS.INACTIVE, 1);
    const before = await countAgentComponentInvocations(store);
    const { spied, writes } = writeCountingPrisma(prisma);
    const facade = maintenanceFacadeFor(spied);

    const result = await facade.rebuildComponentInvocationsFromStoredRows(
      "",
      CURRENT_REVISION
    );

    assert.deepEqual(result, { rebuilt: false, activeRace: false });
    assert.equal(
      writes(),
      0,
      "the falsy-id guard must refuse before enqueuing on the single writer"
    );
    assert.equal(await countAgentComponentInvocations(store), before);

    await facade.rebuildComponentInvocationsFromStoredRows(
      "s1",
      CURRENT_REVISION
    );
    assert.equal(writes(), 1);
  } finally {
    await close();
  }
});

test("ISS-5400: an absent session is not a rebuild and not an active race", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    const result = await maintenanceFacadeFor(
      prisma
    ).rebuildComponentInvocationsFromStoredRows(
      "never-imported",
      CURRENT_REVISION
    );

    assert.deepEqual(result, { rebuilt: false, activeRace: false });
  } finally {
    await close();
  }
});

test("ISS-5400: a NON-TERMINAL session reports an active race so import heals it instead", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(store, "still-running", "active", 1);

    const result = await maintenanceFacadeFor(
      prisma
    ).rebuildComponentInvocationsFromStoredRows(
      "still-running",
      CURRENT_REVISION
    );

    assert.deepEqual(
      result,
      { rebuilt: false, activeRace: true },
      "a non-terminal session must be reported as an active race, not a plain skip"
    );
  } finally {
    await close();
  }
});

test("ISS-8601: a WEDGED non-terminal session is admitted, because no import is coming for it", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    const wedged = new Date(
      Date.parse(NOW) - 48 * 60 * 60 * 1000
    ).toISOString();
    await seedSession(store, "wedged-running", "active", 1, wedged);

    const result = await maintenanceFacadeFor(
      prisma
    ).rebuildComponentInvocationsFromStoredRows(
      "wedged-running",
      CURRENT_REVISION
    );

    assert.notDeepEqual(
      result,
      { rebuilt: false, activeRace: true },
      "a wedged row must NOT be reported as an active race — that refusal is exactly what this ticket removes"
    );
    assert.equal(result.rebuilt, true, "it proceeds to the rebuild");
  } finally {
    await close();
  }
});

test("ISS-5400: a terminal session ALREADY at the current revision is a no-op, not a rebuild (whitlockk #4255)", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(
      store,
      "already-fresh",
      SESSION_STATUS.INACTIVE,
      CURRENT_REVISION
    );

    const result = await maintenanceFacadeFor(
      prisma
    ).rebuildComponentInvocationsFromStoredRows(
      "already-fresh",
      CURRENT_REVISION
    );

    assert.deepEqual(result, { rebuilt: false, activeRace: false });
  } finally {
    await close();
  }
});

test("ISS-5400: a terminal, stale session IS rebuilt", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(store, "stale-terminal", SESSION_STATUS.INACTIVE, 1);

    const result = await maintenanceFacadeFor(
      prisma
    ).rebuildComponentInvocationsFromStoredRows(
      "stale-terminal",
      CURRENT_REVISION
    );

    assert.equal(result.rebuilt, true);
    assert.equal(result.activeRace, false);
  } finally {
    await close();
  }
});

test("ISS-5400: a throwing rebuild is logged and reported, never propagated (the boot sweep must survive one bad session)", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    const logged: string[] = [];
    await close();

    const result = await maintenanceFacadeFor(prisma, (message) =>
      logged.push(message)
    ).rebuildComponentInvocationsFromStoredRows(
      "any-session",
      CURRENT_REVISION
    );

    assert.deepEqual(
      result,
      { rebuilt: false, activeRace: false },
      "a failed rebuild must report not-rebuilt rather than throwing into the sweep"
    );
    assert.equal(
      logged.some((m) =>
        m.includes("rebuildComponentInvocationsFromStoredRows failed")
      ),
      true,
      "the swallowed error must be logged — it is the only trace the sweep leaves"
    );
  } finally {
  }
});

test("ISS-5400: rebuildSessionFromParse refuses a session missing its id or startedAt", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    const facade = maintenanceFacadeFor(prisma);
    const bare = { sessionId: "", startedAt: NOW } as Parameters<
      typeof facade.rebuildSessionFromParse
    >[0];
    const undated = { sessionId: "s1", startedAt: "" } as Parameters<
      typeof facade.rebuildSessionFromParse
    >[0];

    assert.deepEqual(await facade.rebuildSessionFromParse(bare, "claude"), {
      rebuilt: false,
      activeRace: false,
    });
    assert.deepEqual(await facade.rebuildSessionFromParse(undated, "claude"), {
      rebuilt: false,
      activeRace: false,
    });
  } finally {
    await close();
  }
});
