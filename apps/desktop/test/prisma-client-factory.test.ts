import assert from "node:assert/strict";
import { test } from "vitest";
import { makeRecordingQueue, openTestPrisma } from "./prisma-test-utils.js";

const SQLITE_READONLY_PATTERN = /SQLITE_READONLY|readonly/i;

test("client reads over the existing SQLite handle without going through the queue", async () => {
  const queue = makeRecordingQueue();
  const { prisma, close } = await openTestPrisma(queue);
  try {
    assert.equal(await prisma.client.packCatalog.count(), 0);
    assert.equal(queue.runs, 0);
  } finally {
    await close();
  }
});

test("write(fn) routes through the shared queue, passes the client, returns the result", async () => {
  const queue = makeRecordingQueue();
  const { prisma, close } = await openTestPrisma(queue);
  try {
    const created = await prisma.write((client) =>
      client.packCatalog.create({
        data: {
          packId: "p1",
          displayName: "P1",
          githubUrl: "https://example.test/p1",
        },
      })
    );
    assert.equal(created.packId, "p1");
    assert.equal(queue.runs, 1);
    assert.equal(await prisma.client.packCatalog.count(), 1);
  } finally {
    await close();
  }
});

test("read() dispatches to the pool, sees committed data, and never touches the write queue", async () => {
  const queue = makeRecordingQueue();
  const { prisma, close } = await openTestPrisma(queue);
  try {
    await prisma.write((client) =>
      client.packCatalog.create({
        data: {
          packId: "p1",
          displayName: "P1",
          githubUrl: "https://example.test/p1",
        },
      })
    );
    const runsAfterWrite = queue.runs;
    assert.equal(await prisma.read((reader) => reader.packCatalog.count()), 1);
    assert.equal(queue.runs, runsAfterWrite);
  } finally {
    await close();
  }
});

test("read() runs on a query_only connection that rejects writes", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await assert.rejects(
      prisma.read((reader) =>
        reader.$queryRawUnsafe("CREATE TABLE _query_only_probe (x INTEGER)")
      ),
      SQLITE_READONLY_PATTERN
    );
  } finally {
    await close();
  }
});

test("read() reads CONCURRENTLY with an open writer transaction (WAL snapshot, not serialized)", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await prisma.write((client) =>
      client.packCatalog.create({
        data: {
          packId: "committed",
          displayName: "Committed",
          githubUrl: "https://example.test/c",
        },
      })
    );

    let readResolvedDuringOpenTx = false;
    let countSeenDuringTx = -1;
    await prisma.write((client) =>
      client.$transaction(async (tx) => {
        await tx.packCatalog.create({
          data: {
            packId: "uncommitted",
            displayName: "Uncommitted",
            githubUrl: "https://example.test/u",
          },
        });
        countSeenDuringTx = await prisma.read((reader) =>
          reader.packCatalog.count()
        );
        readResolvedDuringOpenTx = true;
      })
    );

    assert.equal(readResolvedDuringOpenTx, true);
    assert.equal(countSeenDuringTx, 1);
    assert.equal(await prisma.read((reader) => reader.packCatalog.count()), 2);
  } finally {
    await close();
  }
});

test("read() exposes a snapshot $transaction for multi-read consistency", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await prisma.write((client) =>
      client.packCatalog.create({
        data: {
          packId: "p1",
          displayName: "P1",
          githubUrl: "https://example.test/p1",
        },
      })
    );
    const result = await prisma.read((reader) =>
      reader.$transaction(async (tx) => {
        const viaDelegate = await tx.packCatalog.count();
        const viaRaw = await tx.$queryRawUnsafe<{ c: number }[]>(
          "SELECT COUNT(*) AS c FROM pack_catalog"
        );
        return { viaDelegate, viaRaw: Number(viaRaw[0]?.c ?? -1) };
      })
    );
    assert.equal(result.viaDelegate, 1);
    assert.equal(result.viaRaw, 1);
  } finally {
    await close();
  }
});

test("concurrent writes serialize in submission order", async () => {
  const queue = makeRecordingQueue();
  const { prisma, close } = await openTestPrisma(queue);
  try {
    const order: string[] = [];
    const first = prisma.write(async (client) => {
      await client.packCatalog.create({
        data: {
          packId: "a",
          displayName: "A",
          githubUrl: "https://example.test/a",
        },
      });
      order.push("a");
    });
    const second = prisma.write(async (client) => {
      await client.packCatalog.create({
        data: {
          packId: "b",
          displayName: "B",
          githubUrl: "https://example.test/b",
        },
      });
      order.push("b");
    });
    await Promise.all([first, second]);

    assert.deepEqual(order, ["a", "b"]);
    assert.equal(queue.runs, 2);
  } finally {
    await close();
  }
});

test("ISS-6339: a throwing statement observer cannot fail the statement it observes", async () => {
  const observed: string[] = [];
  const { prisma, close } = await openTestPrisma(undefined, {
    onStatementSettled: (sql) => {
      observed.push(sql);
      throw new Error("the telemetry recorder is broken");
    },
  });
  try {
    assert.equal(await prisma.client.packCatalog.count(), 0);
    assert.ok(observed.length > 0, "the observer was never called");
  } finally {
    await close();
  }
});

test("ISS-6339: a transactional statement reaches the settle observer", async () => {
  const observed: string[] = [];
  const { prisma, close } = await openTestPrisma(undefined, {
    onStatementSettled: (sql) => observed.push(sql),
  });
  try {
    await prisma.write((client) =>
      client.$transaction(async (tx) => {
        await tx.packCatalog.create({
          data: {
            packId: "tx-observed",
            displayName: "TX",
            githubUrl: "https://example.test/tx",
          },
          select: { packId: true },
        });
      })
    );
    assert.ok(
      observed.some((sql) => sql.toUpperCase().includes("INSERT")),
      `no transactional INSERT observed; saw ${JSON.stringify(observed)}`
    );
  } finally {
    await close();
  }
});
