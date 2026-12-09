import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { SqliteClient } from "../src/main/database/migration/migration-executor.js";
import {
  type CreateDesktopPrismaOptions,
  createDesktopPrisma,
  type DesktopPrisma,
  type WriteSerializer,
} from "../src/main/database/prisma-client.js";
import {
  createWriteQueue,
  type WriteQueueRunOptions,
} from "../src/main/database/write-queue.js";
import { openMigratedTestDatabase } from "./helpers/open-migrated-test-database.js";

export function makeRecordingQueue(): WriteSerializer & { runs: number } {
  const inner = createWriteQueue();
  const queue = {
    runs: 0,
    run<T>(
      fn: () => Promise<T>,
      token?: string,
      opts?: WriteQueueRunOptions
    ): Promise<T> {
      queue.runs += 1;
      return inner.run(fn, token, opts);
    },
  };
  return queue;
}

export type OpenTestPrisma = {
  db: SqliteClient;
  prisma: DesktopPrisma;
  close: () => Promise<void>;
};

export type RawDb = {
  query: (sql: string, params?: unknown[]) => Promise<unknown>;
};

export async function openTestPrisma(
  queue: WriteSerializer = createWriteQueue(),
  options?: CreateDesktopPrismaOptions
): Promise<OpenTestPrisma> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "prisma-test-"));
  const { db, config } = await openMigratedTestDatabase(
    path.join(dir, "agent-dashboard.sqlite")
  );
  const prisma = await createDesktopPrisma(config, queue, options);
  return {
    db,
    prisma,
    close: async () => {
      await prisma.disconnect();
      await db.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
