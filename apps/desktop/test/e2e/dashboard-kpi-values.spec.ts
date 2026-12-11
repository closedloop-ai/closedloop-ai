import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { GitHubConnectAction } from "@repo/app/github/lib/github-connect-action.ts";
import { GITHUB_CONNECT_COPY } from "@repo/app/github/lib/github-connect-copy.ts";
import {
  DESKTOP_RECENT_SESSIONS_DESCRIPTION,
  DESKTOP_RECENT_SESSIONS_TITLE,
  DESKTOP_SYNCED_SESSIONS_TITLE,
  WEB_RECENT_SESSIONS_TITLE,
} from "@repo/app/insights/components/overview/recent-sessions-copy.ts";
import {
  dashboardOnboardedStorageKey,
  dashboardTourSeenStorageKey,
} from "../../src/renderer/components/dashboard/dashboard-storage-keys";
import { DASHBOARD_HEADING } from "./helpers/dashboard-header-copy";
import {
  clickDesktopDateRange,
  DesktopDateRangeLabel,
  gotoNav,
  launchDesktopApp,
} from "./helpers/desktop-app";
import {
  seedClosedAtOnlySinglePrBranch,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";

const SEED = {
  repoFullName: "acme/web",
  branchName: "fea-2939-dashboard-kpi-e2e",
  sessionId: "fea-2939-dashboard-kpi-e2e-session",
  prNumber: 2939,
  closedAt: "2026-05-15T12:00:00.000Z",
} as const;

const CURRENCY_VALUE = /^\$/;

const GATED_STATS_TILE_COUNT = 3;
const GATED_CONNECT_CTA_LABEL =
  GITHUB_CONNECT_COPY[GitHubConnectAction.Connect].cardCtaLabel ??
  GITHUB_CONNECT_COPY[GitHubConnectAction.Connect].ctaLabel;
const GATED_VALUE_TEXT = "No data";

function kpiValue(page: Page, label: string): Locator {
  return page
    .locator('[data-tour="stats"] [data-slot="card"]')
    .filter({ hasText: label })
    .locator('[data-slot="card-title"] span')
    .first();
}

test.describe("Dashboard KPI values (FEA-2939)", () => {
  test("renders numeric KPI card values from a seeded corpus", async () => {
    test.setTimeout(180_000);

    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-dashboard-kpi-claude-")
    );
    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-dashboard-kpi-codex-")
    );
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-dashboard-kpi-udd-")
    );

    try {
      const first = await launchDesktopApp({
        env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
        keepUserDataDir: true,
        userDataDir,
      });
      try {
        await waitForBranchesSchema(userDataDir);
        await first.page.evaluate(
          ([onboardedKey, tourSeenKey]) => {
            localStorage.setItem(onboardedKey, "1");
            localStorage.setItem(tourSeenKey, "1");
          },
          [dashboardOnboardedStorageKey, dashboardTourSeenStorageKey]
        );
      } finally {
        await first.cleanup();
      }

      await seedClosedAtOnlySinglePrBranch(userDataDir, SEED);

      const { page, pageErrors, cleanup } = await launchDesktopApp({
        env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
        keepUserDataDir: true,
        userDataDir,
      });

      try {
        await gotoNav(page, "dashboard");

        await expect(
          page.getByRole("heading", {
            exact: true,
            level: 1,
            name: DASHBOARD_HEADING,
          })
        ).toBeVisible({ timeout: 30_000 });

        await expect(page.getByText("No agent sessions yet")).toHaveCount(0);

        await clickDesktopDateRange(page, DesktopDateRangeLabel.AllTime);

        await expect(kpiValue(page, "Sessions")).toHaveText("1", {
          timeout: 45_000,
        });
        const sessions = page.locator('[data-tour="sessions"]');
        await expect(
          sessions.getByText(DESKTOP_RECENT_SESSIONS_TITLE, { exact: true })
        ).toBeVisible();
        const caption = sessions.getByText(
          DESKTOP_RECENT_SESSIONS_DESCRIPTION,
          { exact: true }
        );
        await expect(caption).toBeVisible();
        await expect(caption).not.toContainText("latest");
        await expect(
          sessions.getByText(WEB_RECENT_SESSIONS_TITLE, { exact: true })
        ).toHaveCount(0);
        await expect(
          sessions.getByText(DESKTOP_SYNCED_SESSIONS_TITLE, { exact: true })
        ).toHaveCount(0);
        const statsCards = page.locator(
          '[data-tour="stats"] [data-slot="card"]'
        );
        await expect(
          statsCards.getByRole("button", {
            exact: true,
            name: GATED_CONNECT_CTA_LABEL,
          })
        ).toHaveCount(GATED_STATS_TILE_COUNT);
        await expect(
          statsCards.filter({ hasText: GATED_VALUE_TEXT })
        ).toHaveCount(GATED_STATS_TILE_COUNT);
        await expect(kpiValue(page, "Cost")).toHaveText(CURRENCY_VALUE);

        await page.screenshot({
          fullPage: true,
          path: test.info().outputPath("dashboard-kpi-values.png"),
        });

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
