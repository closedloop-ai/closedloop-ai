import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { LIST_TOOLBAR_FILTER_LABEL } from "@repo/app/shared/components/list-toolbar-copy.ts";
import { openFilterFieldMenu } from "../../../../e2e/helpers/table-toolbar-popover.ts";
import { headlineCard } from "./helpers/branches-cloud-fixture";
import {
  clickDesktopDateRange,
  DesktopDateRangeLabel,
  gotoNav,
  launchDesktopApp,
} from "./helpers/desktop-app";
import {
  seedAdditionalPullRequest,
  seedClosedAtOnlySinglePrBranch,
  seedNoPullRequestBranch,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";

const REPO = "acme/frontend";
const ACTIVITY_AT = "2026-05-20T12:00:00.000Z";
const MULTI_PR = {
  repoFullName: REPO,
  branchName: "iss-13666-multi-pr",
  sessionId: "iss-13666-multi-pr-session",
} as const;
const NO_PR = {
  repoFullName: REPO,
  branchName: "iss-13666-no-pr",
  sessionId: "iss-13666-no-pr-session",
  activityAt: ACTIVITY_AT,
} as const;

const LINKED_PULL_REQUEST_PATTERN = /Linked pull request/;
const NO_PULL_REQUEST_PATTERN = /No pull request/;

test("counts a multi-PR branch as linked in the Pull request facet", async () => {
  test.setTimeout(180_000);

  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "iss-13666-claude-")
  );
  const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), "iss-13666-codex-"));
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "iss-13666-udd-"));
  const env = { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome };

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

    await seedClosedAtOnlySinglePrBranch(userDataDir, {
      ...MULTI_PR,
      prNumber: 1,
      closedAt: ACTIVITY_AT,
    });
    await seedAdditionalPullRequest(userDataDir, {
      ...MULTI_PR,
      prNumber: 2,
      closedAt: ACTIVITY_AT,
    });
    await seedNoPullRequestBranch(userDataDir, NO_PR);

    const { page, pageErrors, cleanup } = await launchDesktopApp({
      env,
      keepUserDataDir: true,
      userDataDir,
    });

    try {
      await gotoNav(page, "branches");
      await expect(headlineCard(page)).toBeVisible({ timeout: 30_000 });
      await clickDesktopDateRange(page, DesktopDateRangeLabel.AllTime);
      await expect(
        page.locator('a[href^="#/branches/"]').filter({
          hasText: MULTI_PR.branchName,
        })
      ).toBeVisible({ timeout: 30_000 });

      const fields = await openFilterFieldMenu(page, LIST_TOOLBAR_FILTER_LABEL);
      await fields.getByRole("menuitem", { name: "Pull request" }).click();
      await expect(
        page
          .getByRole("menuitem")
          .filter({ hasText: LINKED_PULL_REQUEST_PATTERN })
      ).toContainText("1");
      await expect(
        page.getByRole("menuitem").filter({ hasText: NO_PULL_REQUEST_PATTERN })
      ).toContainText("1");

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
