import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  BASELINE_MIGRATIONS,
  LEGACY_SCHEMA_REASSERT_SEQUENCE,
} from "../src/main/database/migration/baseline-schema.js";
import { openMigrationDatabase } from "../src/main/database/migration/migration-executor.js";
import { runDesktopMigrations } from "../src/main/database/migration/migration-runner.js";
import { MIGRATIONS } from "../src/main/database/migration/migrations-manifest.js";
import {
  createDesktopPrisma,
  type WriteSerializer,
} from "../src/main/database/prisma-client.js";
import type { CapturedStatement } from "../src/main/database/prisma-statement-observers.js";

const passthroughQueue: WriteSerializer = { run: (fn) => fn() };

export async function openInsightsDb(
  label: string,
  onStatement?: (statement: CapturedStatement) => void
) {
  const dir = await mkdtemp(path.join(os.tmpdir(), label));
  const { db, config } = await openMigrationDatabase(
    path.join(dir, "agent-dashboard.sqlite")
  );
  await runDesktopMigrations(db, {
    migrations: MIGRATIONS,
    baselineStatements: LEGACY_SCHEMA_REASSERT_SEQUENCE,
    baselineMigrations: BASELINE_MIGRATIONS,
  });
  const prisma = await createDesktopPrisma(config, passthroughQueue, {
    onStatement,
  });
  return { dir, db, prisma };
}
