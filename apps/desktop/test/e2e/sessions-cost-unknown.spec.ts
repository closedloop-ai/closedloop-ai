import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { LIST_TOOLBAR_FILTER_LABEL } from "@repo/app/shared/components/list-toolbar-copy.ts";
import {
  closeFilterPanel,
  openFilterFieldMenu,
} from "../../../../e2e/helpers/table-toolbar-popover.ts";
import {
  clickDesktopDateRange,
  DesktopDateRangeLabel,
  gotoNav,
  launchDesktopApp,
} from "./helpers/desktop-app";
import {
  mapInactiveLinuxCiWindow,
  selectInactiveLinuxCiMapping,
} from "./helpers/inactive-linux-ci-window";
import {
  type SessionListSeed,
  seedSessionsList,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";

const PRICED_NAME = "iss-4481 priced session";
const UNKNOWN_NAME = "iss-4481 unknown-cost session";
const UNKNOWN_SESSION_ID = "iss-4481-unknown";

const SEEDED: SessionListSeed[] = [
  { sessionId: "iss-4481-priced", name: PRICED_NAME, estimatedCost: 4.25 },

  { sessionId: UNKNOWN_SESSION_ID, name: UNKNOWN_NAME, idle: true },
];

test.describe("Sessions Cost = Unknown filter (ISS-4481)", () => {
  test("narrows to the — (missing-cost) rows and drops the priced row", async () => {
    test.setTimeout(180_000);

    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-cost-unknown-claude-")
    );

    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-cost-unknown-codex-")
    );
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-cost-unknown-udd-")
    );

    try {
      const first = await launchDesktopApp({
        env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
        keepUserDataDir: true,
        userDataDir,
      });
      try {
        await waitForBranchesSchema(userDataDir);
      } finally {
        await first.cleanup();
      }

      await seedSessionsList(userDataDir, SEEDED);

      const { app, page, pageErrors, cleanup } = await launchDesktopApp({
        env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
        keepUserDataDir: true,
        userDataDir,
      });

      try {
        await gotoNav(page, "sessions");

        await clickDesktopDateRange(page, DesktopDateRangeLabel.AllTime);

        await expect(page.getByRole("link", { name: PRICED_NAME })).toBeVisible(
          {
            timeout: 30_000,
          }
        );
        await expect(
          page.getByRole("link", { name: UNKNOWN_NAME })
        ).toBeVisible({ timeout: 30_000 });

        await mapInactiveLinuxCiWindow(
          app,
          page,
          selectInactiveLinuxCiMapping(
            { platform: process.platform, env: process.env },
            true
          )
        );

        // Open Filters -> Add filter -> Cost -> Unknown.
        const fields = await openFilterFieldMenu(
          page,
          LIST_TOOLBAR_FILTER_LABEL
        );

        await fields.getByRole("menuitem", { name: "Cost" }).click();
        await page.getByRole("menuitem", { name: "Unknown" }).click();
        // Dismiss the menus and the panel so the list is interactable for
        // assertions.
        await closeFilterPanel(page, LIST_TOOLBAR_FILTER_LABEL);

        await expect(
          page.getByRole("link", { name: UNKNOWN_NAME })
        ).toBeVisible({ timeout: 30_000 });
        await expect(page.getByRole("link", { name: PRICED_NAME })).toHaveCount(
          0
        );

        expect(pageErrors).toEqual([]);
      } finally {
        await cleanup();
      }
    } finally {
      fs.rmSync(claudeHome, { force: true, recursive: true });
      fs.rmSync(codexHome, { force: true, recursive: true });
      fs.rmSync(userDataDir, { force: true, recursive: true });
    }
  });
});
