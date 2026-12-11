import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { openMigrationDatabase } from "../src/main/database/migration/migration-executor.js";
import {
  createDesktopPrisma,
  type DesktopPrisma,
} from "../src/main/database/prisma-client.js";
import { createWriteQueue } from "../src/main/database/write-queue.js";

async function openProbe(): Promise<{
  prisma: DesktopPrisma;
  close: () => Promise<void>;
}> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "prisma-raw-coercion-"));
  const { db, config } = await openMigrationDatabase(
    path.join(dir, "probe.sqlite")
  );
  const prisma = await createDesktopPrisma(config, createWriteQueue());
  await prisma.write((client) =>
    client.$executeRawUnsafe(
      `CREATE TABLE probe (
         id TEXT PRIMARY KEY,
         flag INTEGER,
         ts TEXT,
         payload TEXT,
         note TEXT
       )`
    )
  );
  return {
    prisma,
    close: async () => {
      await prisma.disconnect();
      await db.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

test("translates $N placeholders to ?N so out-of-order params bind by index", async () => {
  const { prisma, close } = await openProbe();
  try {
    const rows = await prisma.client.$queryRawUnsafe<
      { b_first: number | bigint; c_second: string; a_third: string }[]
    >("SELECT $2 AS b_first, $3 AS c_second, $1 AS a_third", "A", 2, "C");
    assert.equal(Number(rows[0]?.b_first), 2);
    assert.equal(rows[0]?.c_second, "C");
    assert.equal(rows[0]?.a_third, "A");
  } finally {
    await close();
  }
});

test("coerces boolean/Date/object/undefined/bigint binds inside a $transaction", async () => {
  const { prisma, close } = await openProbe();
  try {
    const ts = new Date("2026-06-24T00:00:00.000Z");
    await prisma.write((client) =>
      client.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(
          `INSERT INTO probe (id, flag, ts, payload, note)
           VALUES ($1, $2, $3, $4, $5)`,
          "row-coerce",
          true,
          ts,
          { kind: "x", big: 123n },
          undefined
        );
      })
    );

    const rows = await prisma.client.$queryRawUnsafe<
      {
        flag: number | bigint;
        ts: string;
        payload: string;
        note: string | null;
      }[]
    >("SELECT flag, ts, payload, note FROM probe WHERE id = $1", "row-coerce");
    const row = rows[0];
    assert.equal(Number(row?.flag), 1);
    assert.equal(row?.ts, ts.toISOString());
    assert.deepEqual(JSON.parse(row?.payload ?? "null"), {
      kind: "x",
      big: 123,
    });
    assert.equal(row?.note, null);
  } finally {
    await close();
  }
});

test("coerces a boolean false bind to 0 on the read escape hatch outside a transaction", async () => {
  const { prisma, close } = await openProbe();
  try {
    await prisma.write((client) =>
      client.$executeRawUnsafe(
        "INSERT INTO probe (id, flag) VALUES ($1, $2)",
        "row-false",
        false
      )
    );
    const rows = await prisma.client.$queryRawUnsafe<{ id: string }[]>(
      "SELECT id FROM probe WHERE flag = $1",
      false
    );
    assert.equal(rows[0]?.id, "row-false");
  } finally {
    await close();
  }
});
