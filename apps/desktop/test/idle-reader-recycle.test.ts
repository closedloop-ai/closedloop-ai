import assert from "node:assert/strict";
import { test } from "vitest";
import { createWriteQueue } from "../src/main/database/write-queue.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const READ_QUERY_ONLY = "PRAGMA query_only";
const READ_ONE = "SELECT 1 AS n";

test("idle readers recycle without breaking reads or dropping reader PRAGMAs", async () => {
  let recycles = 0;
  let firstRecycled: (() => void) | undefined;
  const firstRecycle = new Promise<void>((resolve) => {
    firstRecycled = resolve;
  });
  const { prisma, close } = await openTestPrisma(createWriteQueue(), {
    readerPoolSize: 1,
    readerRecycleIntervalMs: 25,
    onReaderRecycle: () => {
      recycles += 1;
      firstRecycled?.();
    },
  });
  try {
    const before = await prisma.read((r) =>
      r.$queryRawUnsafe<{ query_only: number }[]>(READ_QUERY_ONLY)
    );
    assert.equal(before[0]?.query_only, 1);

    await Promise.race([
      firstRecycle,
      new Promise<never>((_, reject) =>
        setTimeout(
          () => reject(new Error("no reader recycle observed within 5s")),
          5000
        )
      ),
    ]);
    assert.ok(recycles >= 1, "expected at least one idle-reader recycle");

    const rows = await prisma.read((r) =>
      r.$queryRawUnsafe<{ n: number }[]>(READ_ONE)
    );
    assert.equal(Number(rows[0]?.n), 1);

    const after = await prisma.read((r) =>
      r.$queryRawUnsafe<{ query_only: number }[]>(READ_QUERY_ONLY)
    );
    assert.equal(after[0]?.query_only, 1);
  } finally {
    await close();
  }
});

test("recycling does not tear out an in-flight read", async () => {
  const { prisma, close } = await openTestPrisma(createWriteQueue(), {
    readerPoolSize: 1,
    readerRecycleIntervalMs: 10,
  });
  try {
    const results = await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        prisma.read((r) =>
          r.$queryRawUnsafe<{ n: number }[]>(`SELECT ${i} AS n`)
        )
      )
    );
    results.forEach((rows, i) => {
      assert.equal(Number(rows[0]?.n), i);
    });
  } finally {
    await close();
  }
});
