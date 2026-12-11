import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, test } from "vitest";
import { openMigrationDatabase } from "../src/main/database/migration/migration-executor.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const tempDirs: string[] = [];

afterAll(async () => {
  await Promise.all(
    tempDirs.map((dir) => rm(dir, { recursive: true, force: true }))
  );
});

test("connection pragmas configure cache_size and mmap_size", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "libsql-pragmas-"));
  tempDirs.push(dir);
  const { db } = await openMigrationDatabase(path.join(dir, "t.sqlite"));

  try {
    const cache = await db.query<{ cache_size: number }>("PRAGMA cache_size");
    assert.equal(cache.rows[0]?.cache_size, -16_384);

    const mmap = await db.query<{ mmap_size: number }>("PRAGMA mmap_size");
    assert.equal(mmap.rows[0]?.mmap_size, 134_217_728);

    const journalLimit = await db.query<{ journal_size_limit: number }>(
      "PRAGMA journal_size_limit"
    );
    assert.equal(journalLimit.rows[0]?.journal_size_limit, 67_108_864);
  } finally {
    await db.close();
  }
});

test("prisma reader connections apply the same read PRAGMAs + query_only", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    const [cache] = await prisma.read((reader) =>
      reader.$queryRawUnsafe<{ cache_size: number }[]>("PRAGMA cache_size")
    );
    assert.equal(cache?.cache_size, -16_384);

    const [mmap] = await prisma.read((reader) =>
      reader.$queryRawUnsafe<{ mmap_size: number }[]>("PRAGMA mmap_size")
    );
    assert.equal(mmap?.mmap_size, 134_217_728);

    const [queryOnly] = await prisma.read((reader) =>
      reader.$queryRawUnsafe<{ query_only: number }[]>("PRAGMA query_only")
    );
    assert.equal(queryOnly?.query_only, 1);
  } finally {
    await close();
  }
});
