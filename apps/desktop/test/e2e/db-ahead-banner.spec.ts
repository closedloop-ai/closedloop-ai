import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  launchDesktopApp,
  seedDesktopFeatureFlags,
} from "./helpers/desktop-app";
import {
  seedFutureMigrationRow,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";

const DB_AHEAD_BANNER_FLAG_KEY = "db-ahead-banner";
const DB_AHEAD_BANNER_COPY = /saved by a newer version of this app/i;
const CHECK_FOR_UPDATES_LABEL = /check for updates/i;

test.describe("Agent Monitor DB-ahead banner", () => {
  test("surfaces the update-required banner when the local DB is ahead of the app", async () => {
    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-db-ahead-codex-")
    );
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-db-ahead-udd-")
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

      await seedFutureMigrationRow(userDataDir);

      const { app, page, cleanup } = await launchDesktopApp({
        beforeLaunch: (launchUserDataDir) => {
          seedDesktopFeatureFlags(launchUserDataDir, {
            [DB_AHEAD_BANNER_FLAG_KEY]: true,
          });
        },
        env: { CODEX_HOME: codexHome },
        keepUserDataDir: true,
        userDataDir,
      });

      try {
        await expect(page.getByText(DB_AHEAD_BANNER_COPY)).toBeVisible({
          timeout: 30_000,
        });
        await expect(
          page.getByRole("button", { name: CHECK_FOR_UPDATES_LABEL })
        ).toBeVisible();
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
