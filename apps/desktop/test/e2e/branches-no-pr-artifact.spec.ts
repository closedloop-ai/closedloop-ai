import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { headlineCard } from "./helpers/branches-cloud-fixture";
import {
  clickDesktopDateRange,
  DesktopDateRangeLabel,
  gotoNav,
  launchDesktopApp,
} from "./helpers/desktop-app";
import {
  seedNoPullRequestBranch,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";

const SEED = {
  repoFullName: "acme/frontend",
  branchName: "fea-2528-no-pr-local-branch",
  sessionId: "branches-no-pr-e2e-session",
  activityAt: "2026-05-20T12:00:00.000Z",
} as const;

const PR_NUMBER_TEXT_RE = /#\d+/;

test.describe("Branches no-PR local artifact (FEA-2528)", () => {
  test("lists a linked branch artifact without a pull_request row", async () => {
    test.setTimeout(180_000);

    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-branches-no-pr-claude-")
    );
    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-branches-no-pr-codex-")
    );
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-branches-no-pr-udd-")
    );
    const env = {
      CLAUDE_HOME: claudeHome,
      CODEX_HOME: codexHome,
    };

    try {
      const firstLaunch = await launchDesktopApp({
        env,
        keepUserDataDir: true,
        userDataDir,
      });
      try {
        await waitForBranchesSchema(userDataDir);
      } finally {
        await firstLaunch.cleanup();
      }

      await seedNoPullRequestBranch(userDataDir, SEED);

      const { page, pageErrors, cleanup } = await launchDesktopApp({
        env,
        keepUserDataDir: true,
        userDataDir,
      });

      try {
        await gotoNav(page, "branches");
        await expect(
          page.locator("header").getByText("Branches", { exact: true })
        ).toBeVisible({ timeout: 30_000 });
        await expect(headlineCard(page)).toBeVisible({
          timeout: 30_000,
        });

        await clickDesktopDateRange(page, DesktopDateRangeLabel.AllTime);

        const branchLink = page
          .locator('a[href^="#/branches/"]')
          .filter({ hasText: SEED.branchName });
        const branchRow = page.locator("div.grid.h-11").filter({
          has: branchLink,
        });

        await expect(branchRow).toBeVisible({ timeout: 30_000 });
        await expect(
          branchRow.getByText("frontend", { exact: true })
        ).toBeVisible();
        await expect(
          branchRow.getByText("Draft", { exact: true })
        ).toBeVisible();

        await expect(branchRow.getByText(PR_NUMBER_TEXT_RE)).toHaveCount(0);
        await expect(branchRow.locator('a[href*="/pull/"]')).toHaveCount(0);

        expect(pageErrors).toEqual([]);
      } finally {
        await cleanup();
      }
    } finally {
      fs.rmSync(userDataDir, { recursive: true, force: true });
      fs.rmSync(claudeHome, { recursive: true, force: true });
      fs.rmSync(codexHome, { recursive: true, force: true });
    }
  });
});
