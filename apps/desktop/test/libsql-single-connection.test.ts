import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createClient } from "@libsql/client";
import { test } from "vitest";
import { openMigrationDatabase } from "../src/main/database/migration/migration-executor.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const BUSY_TIMEOUT_MS = 15_000;
const READONLY_ERROR = /readonly|READONLY/;

function fdCount(): number | null {
  try {
    return readdirSync("/dev/fd").length;
  } catch {
    return null;
  }
}

test("writer keeps its connection PRAGMAs across an interactive $transaction", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    const readBusyTimeout = async () => {
      const rows = await prisma.client.$queryRawUnsafe<
        { timeout: number | bigint }[]
      >("PRAGMA busy_timeout");
      return Number(rows[0]?.timeout);
    };
    assert.equal(await readBusyTimeout(), BUSY_TIMEOUT_MS);

    await prisma.write((client) =>
      client.$transaction(async (tx) => {
        await tx.$queryRawUnsafe("SELECT 1");
      })
    );

    assert.equal(await readBusyTimeout(), BUSY_TIMEOUT_MS);
  } finally {
    await close();
  }
});

test("reader keeps query_only=ON across a snapshot $transaction", async () => {
  const { prisma, close } = await openTestPrisma(undefined, {
    readerPoolSize: 1,
  });
  try {
    await prisma.read((reader) =>
      reader.$transaction(async (tx) => {
        await tx.$queryRawUnsafe("SELECT 1");
      })
    );

    const [queryOnly] = await prisma.read((reader) =>
      reader.$queryRawUnsafe<{ query_only: number | bigint }[]>(
        "PRAGMA query_only"
      )
    );
    assert.equal(Number(queryOnly?.query_only), 1);

    await assert.rejects(
      prisma.read((reader) =>
        reader.$queryRawUnsafe(
          "INSERT INTO sessions (id, status) VALUES ('ro-probe', 'running')"
        )
      ),
      READONLY_ERROR
    );
  } finally {
    await close();
  }
});

test("a burst of interactive transactions does not leak file descriptors", {
  skip: fdCount() === null,
}, async () => {
  const before = fdCount() as number;
  const { prisma, close } = await openTestPrisma();
  try {
    const ROUNDS = 40;
    for (let i = 0; i < ROUNDS; i++) {
      await prisma.write((client) =>
        client.$transaction(async (tx) => {
          await tx.$executeRawUnsafe(
            `INSERT OR REPLACE INTO sessions (id, status) VALUES ('fd-${i}', 'running')`
          );
        })
      );
      await prisma.read((reader) =>
        reader.$transaction(async (tx) => {
          await tx.$queryRawUnsafe("SELECT COUNT(*) AS n FROM sessions");
        })
      );
    }
    const after = fdCount();
    assert.ok(after !== null, "fd count readable after run");
    assert.ok(
      (after as number) - before < 20,
      `fd count grew from ${before} to ${after} across 40×2 transactions`
    );
  } finally {
    await close();
  }
});

test("migration handle keeps its PRAGMAs across db.transaction()", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "libsql-single-conn-"));
  try {
    const { db } = await openMigrationDatabase(path.join(dir, "t.sqlite"));
    try {
      await db.exec(
        "CREATE TABLE IF NOT EXISTS probe (id INTEGER PRIMARY KEY)"
      );
      await db.transaction(async (tx) => {
        await tx.exec("INSERT INTO probe (id) VALUES (1)");
      });
      const result = await db.query<{ timeout: number }>("PRAGMA busy_timeout");
      assert.equal(Number(result.rows[0]?.timeout), BUSY_TIMEOUT_MS);
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("client.executeMultiple inside a caller-owned transaction does not roll it back", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "libsql-single-conn-"));
  try {
    const client = createClient({
      url: `file:${path.join(dir, "t.sqlite")}`,
      intMode: "number",
    });
    try {
      await client.execute(
        "CREATE TABLE probe (id INTEGER PRIMARY KEY, note TEXT)"
      );
      const tx = await client.transaction("deferred");
      await tx.execute("INSERT INTO probe (id, note) VALUES (1, 'in-txn')");
      await client.executeMultiple(
        "CREATE TABLE IF NOT EXISTS side_a (id INTEGER); CREATE TABLE IF NOT EXISTS side_b (id INTEGER);"
      );
      await tx.commit();
      const rows = await client.execute("SELECT COUNT(*) AS n FROM probe");
      assert.equal(Number(rows.rows[0]?.n), 1);
    } finally {
      client.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
