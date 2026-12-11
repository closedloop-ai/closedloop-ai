import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { isolatedHarnessHomes } from "../helpers/isolated-harness-homes";
import {
  gotoNav,
  launchDesktopApp,
  widenToAllTime,
} from "./helpers/desktop-app";
import {
  seedClosedAtOnlySinglePrBranch,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";

const SEED = {
  repoFullName: "acme/web",
  branchName: "fea-2159-median-pr-size-e2e",
  sessionId: "median-pr-size-e2e-session",
  prNumber: 2159,
  closedAt: "2026-05-15T12:00:00.000Z",
} as const;

const MATCHING_TOTAL_CAPTION = "Matching current filters.";

const BRANCH_UNAVAILABLE_LABEL = "Unavailable";

test.describe("Branches Median PR size card (FEA-2949)", () => {
  test("single-PR branch with no stored LOC never renders Median PR size as 0", async () => {
    test.setTimeout(180_000);

    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-median-pr-size-claude-")
    );
    const harnessHomesRoot = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-median-pr-size-homes-")
    );
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-median-pr-size-udd-")
    );

    try {
      const first = await launchDesktopApp({
        userDataDir,
        keepUserDataDir: true,
        env: {
          ...isolatedHarnessHomes(harnessHomesRoot),
          CLAUDE_HOME: claudeHome,
        },
      });
      await waitForBranchesSchema(userDataDir);
      await first.cleanup();

      await seedClosedAtOnlySinglePrBranch(userDataDir, SEED);

      const { page, pageErrors, cleanup } = await launchDesktopApp({
        userDataDir,
        keepUserDataDir: true,
        env: {
          ...isolatedHarnessHomes(harnessHomesRoot),
          CLAUDE_HOME: claudeHome,
        },
      });

      try {
        await gotoNav(page, "branches");
        await expect(
          page.locator("header").getByText("Branches", { exact: true })
        ).toBeVisible({ timeout: 30_000 });

        await widenToAllTime(page);

        const visibleCards = page.locator('[data-slot="card"]:visible');
        await expect(
          visibleCards.filter({ hasText: MATCHING_TOTAL_CAPTION })
        ).toBeVisible({ timeout: 30_000 });
        await expect(
          visibleCards.filter({ hasText: "Median PR size" })
        ).toHaveCount(0);

        const branchRow = page
          .locator("tr:visible, [role='row']:visible")
          .filter({ hasText: SEED.branchName })
          .first();
        await expect(branchRow).toBeVisible({ timeout: 30_000 });
        const changesCell = branchRow.locator(
          '[role="gridcell"][data-column-id="changes"]'
        );
        await expect(changesCell).toBeVisible({ timeout: 30_000 });
        await expect(
          changesCell.getByText(BRANCH_UNAVAILABLE_LABEL, { exact: true })
        ).toBeVisible();

        await page.screenshot({
          path: test.info().outputPath("median-card-e2e.png"),
          fullPage: true,
        });

        expect(pageErrors).toEqual([]);
      } finally {
        await cleanup();
      }
    } finally {
      fs.rmSync(userDataDir, { recursive: true, force: true });
      fs.rmSync(claudeHome, { recursive: true, force: true });
      fs.rmSync(harnessHomesRoot, { recursive: true, force: true });
    }
  });
});
