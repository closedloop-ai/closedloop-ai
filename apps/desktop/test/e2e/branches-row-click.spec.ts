import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  ARTIFACT_DETAIL_TAB_LABELS,
  ArtifactDetailTab,
} from "@repo/app/shared/lib/artifact-detail-tab.ts";
import { dragAcrossGridRows } from "../../../../packages/app/shared/__tests__/grid-pointer-e2e.ts";
import { headlineCard } from "./helpers/branches-cloud-fixture";
import {
  breadcrumbParentLink,
  clickDesktopDateRange,
  DesktopDateRangeLabel,
  gotoNav,
  launchDesktopApp,
  seedDesktopFeatureFlags,
} from "./helpers/desktop-app";
import {
  seedNoPullRequestBranch,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";

const SEED = {
  repoFullName: "acme/frontend",
  branchName: "fea-2939-branch-row-click",
  sessionId: "fea-2939-branch-row-click-session",
  activityAt: "2026-05-20T12:00:00.000Z",
} as const;

const BRANCH_DETAIL_HASH = /^#\/branches\/.+/;
const BRANCHES_LIST_HREF = /\/branches$/;
const BRANCH_SESSIONS_HASH = new RegExp(
  String.raw`^#/branches/.+\?tab=${ArtifactDetailTab.Sessions}$`
);
const SESSIONS_TAB_NAME =
  ARTIFACT_DETAIL_TAB_LABELS[ArtifactDetailTab.Sessions];
const LINKED_SESSION_COUNT_NAME = "1 linked session";
test.describe("Branches row click → detail (FEA-2939)", () => {
  test("ISS-13479 AC-002 AC-003 AC-007 Desktop Branches plain drag selects a range", async () => {
    test.setTimeout(180_000);
    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-branches-drag-claude-")
    );
    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-branches-drag-codex-")
    );
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-branches-drag-udd-")
    );
    try {
      const firstLaunch = await launchDesktopApp({
        env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
        keepUserDataDir: true,
        userDataDir,
      });
      try {
        await waitForBranchesSchema(userDataDir);
      } finally {
        await firstLaunch.cleanup();
      }
      await seedNoPullRequestBranch(userDataDir, SEED);
      const secondName = "iss-13479-second-branch";
      await seedNoPullRequestBranch(userDataDir, {
        ...SEED,
        branchName: secondName,
        sessionId: "iss-13479-second-session",
      });
      const { page, pageErrors, cleanup } = await launchDesktopApp({
        env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
        keepUserDataDir: true,
        userDataDir,
      });
      try {
        await gotoNav(page, "branches");
        await clickDesktopDateRange(page, DesktopDateRangeLabel.AllTime);
        const grid = page.getByRole("grid");
        const first = grid
          .locator("[data-grid-row]")
          .filter({ hasText: SEED.branchName });
        const second = grid
          .locator("[data-grid-row]")
          .filter({ hasText: secondName });
        await expect(first).toBeVisible({ timeout: 30_000 });
        await expect(second).toBeVisible();
        await expect(first).toHaveAttribute("draggable", "false");
        await dragAcrossGridRows(page, first, second);
        await expect(first).toHaveAttribute("aria-selected", "true");
        await expect(second).toHaveAttribute("aria-selected", "true");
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

  test("clicking a branch row opens its detail view", async () => {
    test.setTimeout(180_000);

    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-branch-row-click-claude-")
    );
    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-branch-row-click-codex-")
    );
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-branch-row-click-udd-")
    );

    try {
      const firstLaunch = await launchDesktopApp({
        env: {
          CLAUDE_HOME: claudeHome,
          CODEX_HOME: codexHome,
        },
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
        env: {
          CLAUDE_HOME: claudeHome,
          CODEX_HOME: codexHome,
        },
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
        await expect(branchLink).toBeVisible({ timeout: 30_000 });

        await branchLink.click();

        await expect
          .poll(() => page.evaluate(() => window.location.hash), {
            timeout: 15_000,
          })
          .toMatch(BRANCH_DETAIL_HASH);

        const backLink = breadcrumbParentLink(page, "Branches");
        await expect(backLink).toBeVisible({ timeout: 30_000 });

        await expect(backLink).toHaveAttribute("href", BRANCHES_LIST_HREF);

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

  test("clicking the linked-session count opens the branch detail on the Sessions tab", async () => {
    test.setTimeout(180_000);

    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-branch-session-count-claude-")
    );
    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-branch-session-count-codex-")
    );
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-branch-session-count-udd-")
    );

    try {
      const firstLaunch = await launchDesktopApp({
        env: {
          CLAUDE_HOME: claudeHome,
          CODEX_HOME: codexHome,
        },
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
        beforeLaunch: (launchUserDataDir) => {
          seedDesktopFeatureFlags(launchUserDataDir, {});
        },
        env: {
          CLAUDE_HOME: claudeHome,
          CODEX_HOME: codexHome,
        },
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
        await expect(branchLink).toBeVisible({ timeout: 30_000 });

        const sessionCountLink = page.getByRole("link", {
          name: LINKED_SESSION_COUNT_NAME,
        });
        await expect(sessionCountLink).toBeVisible({ timeout: 30_000 });
        await expect(sessionCountLink).toHaveAttribute(
          "href",
          BRANCH_SESSIONS_HASH
        );
        await expect(
          page.locator('a[href^="#/sessions/"]:visible')
        ).toHaveCount(0);
        await sessionCountLink.click();

        await expect
          .poll(() => page.evaluate(() => window.location.hash), {
            timeout: 15_000,
          })
          .toMatch(BRANCH_SESSIONS_HASH);

        const sessionsTab = page.getByRole("tab", {
          exact: true,
          name: SESSIONS_TAB_NAME,
        });
        await expect(sessionsTab).toHaveAttribute("aria-selected", "true", {
          timeout: 30_000,
        });
        await expect(
          page.getByRole("tab", {
            exact: true,
            name: ARTIFACT_DETAIL_TAB_LABELS[ArtifactDetailTab.Artifact],
          })
        ).toHaveAttribute("aria-selected", "false");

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
