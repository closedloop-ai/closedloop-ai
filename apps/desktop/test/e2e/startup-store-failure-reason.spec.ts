import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { launchDesktopApp } from "./helpers/desktop-app";
import {
  applyDesktopBusyTimeout,
  MIGRATION_TRACKING_TABLE,
  openSeedClient,
  SEED_SCHEMA_TIMEOUT_MS,
  waitForTablesPresent,
} from "./helpers/desktop-seed-core";
import { waitForBranchesSchema } from "./helpers/seed-branches-db";

const CHECKSUM_DRIFT_COPY = /inconsistent migration history/i;
const RECOVERY_LINK_LABEL = "See recovery steps";
const RECOVERY_LINK_HREF_SUFFIX = /#session-library-needs-attention$/;
const DRIFTED_CHECKSUM = "d".repeat(64);

test.describe("Startup bar store failure", () => {
  test("ISS-13909: states the checksum-drift refusal and links the recovery steps", async () => {
    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-store-failure-codex-")
    );
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-store-failure-udd-")
    );

    try {
      const first = await launchDesktopApp({
        env: { CODEX_HOME: codexHome },
        keepUserDataDir: true,
        userDataDir,
      });
      try {
        await waitForBranchesSchema(userDataDir);
      } finally {
        await first.cleanup();
      }

      await driftLatestMigrationChecksum(userDataDir);

      const { app, page, cleanup } = await launchDesktopApp({
        env: { CODEX_HOME: codexHome },
        keepUserDataDir: true,
        userDataDir,
      });

      try {
        const link = page.getByRole("link", { name: RECOVERY_LINK_LABEL });
        await expect(link).toBeVisible({ timeout: 30_000 });
        await expect(link).toHaveAttribute("href", RECOVERY_LINK_HREF_SUFFIX);
        await expect(
          page.getByRole("status").filter({ has: link })
        ).toContainText(CHECKSUM_DRIFT_COPY);
        expect(app.windows().length).toBeGreaterThan(0);
      } finally {
        await cleanup();
      }
    } finally {
      fs.rmSync(codexHome, { recursive: true, force: true });
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  });
});

async function driftLatestMigrationChecksum(
  userDataDir: string
): Promise<void> {
  const client = openSeedClient(userDataDir);
  try {
    await applyDesktopBusyTimeout(client);
    await waitForTablesPresent(
      client,
      [MIGRATION_TRACKING_TABLE],
      SEED_SCHEMA_TIMEOUT_MS
    );
    const result = await client.execute({
      sql: `UPDATE "${MIGRATION_TRACKING_TABLE}" SET "checksum" = ?
            WHERE "name" = (SELECT MAX("name") FROM "${MIGRATION_TRACKING_TABLE}")`,
      args: [DRIFTED_CHECKSUM],
    });
    expect(result.rowsAffected).toBe(1);
    await client.execute("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    client.close();
  }
}
