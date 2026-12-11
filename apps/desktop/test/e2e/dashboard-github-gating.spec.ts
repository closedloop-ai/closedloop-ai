import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { GitHubConnectAction } from "@repo/app/github/lib/github-connect-action.ts";
import { GITHUB_CONNECT_COPY } from "@repo/app/github/lib/github-connect-copy.ts";
import {
  dashboardOnboardedStorageKey,
  dashboardTourSeenStorageKey,
} from "../../src/renderer/components/dashboard/dashboard-storage-keys";
import { DASHBOARD_HEADING } from "./helpers/dashboard-header-copy";
import { gotoNav, launchDesktopApp } from "./helpers/desktop-app";
import {
  seedClosedAtOnlySinglePrBranch,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";

const CONNECT_GITHUB_LABEL = "Connect to GitHub";
const RETIRED_SIGN_UP_LABEL = "Sign up with GitHub";
const GATED_METRIC_SENTENCE =
  GITHUB_CONNECT_COPY[GitHubConnectAction.Connect].gatedMetricExplanation;
const GATED_CARD_SENTENCE =
  GITHUB_CONNECT_COPY[GitHubConnectAction.Connect].cardSupportingCopy ?? "";
const SEED = {
  repoFullName: "acme/web",
  branchName: "fea-2383-dashboard-gating-e2e",
  sessionId: "dashboard-github-gating-e2e-session",
  prNumber: 2383,
  closedAt: "2026-07-07T12:00:00.000Z",
} as const;

const AI_IMPACT_GITHUB_METRIC_COUNT = 3;
const NO_DATA_TEXT = "No data";
const REPO_CHART_TITLE = "Merged PRs by repository";

test.describe("Dashboard GitHub metric gating", () => {
  test("renders the Connect GitHub affordance on the real Desktop Dashboard", async () => {
    test.setTimeout(180_000);

    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-dashboard-gating-claude-")
    );
    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-dashboard-gating-codex-")
    );
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-dashboard-gating-udd-")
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

        await expect(
          page
            .getByRole("button", { exact: true, name: CONNECT_GITHUB_LABEL })
            .first()
        ).toBeVisible({ timeout: 45_000 });
        await expect(
          page.getByRole("button", {
            exact: true,
            name: RETIRED_SIGN_UP_LABEL,
          })
        ).toHaveCount(0);
        await expect(page.getByText(GATED_METRIC_SENTENCE)).toHaveCount(0);
        await expect(page.getByText(GATED_CARD_SENTENCE).first()).toBeVisible();

        const impact = page.locator('[data-tour="impact"]');
        await expect(
          impact.getByRole("button", {
            exact: true,
            name: CONNECT_GITHUB_LABEL,
          })
        ).toHaveCount(AI_IMPACT_GITHUB_METRIC_COUNT);
        await expect(
          impact.getByText(NO_DATA_TEXT, { exact: true })
        ).toHaveCount(AI_IMPACT_GITHUB_METRIC_COUNT);
        await expect(
          page
            .locator('[data-slot="card"]')
            .filter({ hasText: REPO_CHART_TITLE })
            .getByRole("button", { exact: true, name: CONNECT_GITHUB_LABEL })
        ).toHaveCount(1);

        await page.screenshot({
          fullPage: true,
          path: test.info().outputPath("dashboard-github-gating.png"),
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
