import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { BranchMetricAvailability } from "@repo/api/src/types/branch-metrics.ts";
import {
  ARTIFACT_DETAIL_TAB_LABELS,
  ArtifactDetailTab,
} from "@repo/app/shared/lib/artifact-detail-tab.ts";
import { createBranchesListParityData } from "../../../../e2e/helpers/branches-list-parity-data";
import {
  clickDesktopDateRange,
  DesktopDateRangeLabel,
  gotoNav,
  launchDesktopApp,
} from "./helpers/desktop-app";
import { waitForBranchesSchema } from "./helpers/seed-branches-db";
import {
  type SharedSessionLocPerDollarSeed,
  seedSharedSessionLocPerDollarBranches,
} from "./helpers/seed-loc-per-dollar-db";

const branchesListParityData = createBranchesListParityData();
const { branches, expectations, repoDisplayName, repoFullName, session } =
  branchesListParityData;
const CARD_SELECTOR = '[data-slot="card"]';
const CARD_VALUE_SELECTOR = '[data-slot="card-title"]';
const ALL_TIME_RANGE_LABEL = DesktopDateRangeLabel.AllTime;
const FINITE_RANGE_LABEL = DesktopDateRangeLabel.Last30Days;

const SEED: SharedSessionLocPerDollarSeed = {
  branches: [
    {
      branchId: branches.recent.id,
      branchName: branches.recent.name,
      mergedAt: branches.recent.activityAt,
      prNumber: branches.recent.prNumber,
    },
    {
      branchId: branches.older.id,
      branchName: branches.older.name,
      mergedAt: branches.older.activityAt,
      prNumber: branches.older.prNumber,
    },
  ],
  costUsd: session.costUsd,
  repoFullName,
  sessionId: session.id,
};

test.describe("Guest Branches local metrics", () => {
  test("keeps windowed rows and phase attribution without a false cohort ratio", async () => {
    test.setTimeout(180_000);

    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-value-per-dollar-claude-")
    );
    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-value-per-dollar-codex-")
    );
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-value-per-dollar-udd-")
    );
    const env = {
      CLAUDE_HOME: claudeHome,
      CODEX_HOME: codexHome,
    };

    try {
      const first = await launchDesktopApp({
        env,
        keepUserDataDir: true,
        userDataDir,
      });
      await waitForBranchesSchema(userDataDir);
      await first.cleanup();

      await seedSharedSessionLocPerDollarBranches(userDataDir, SEED);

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

        await clickDesktopDateRange(page, ALL_TIME_RANGE_LABEL);
        await assertCanonicalBranchRow(page, branches.recent);
        await assertCanonicalBranchRow(page, branches.older);
        expect(await readCanonicalMetricSnapshot(page)).toEqual({
          aiSpendUsd: {
            state: BranchMetricAvailability.Unavailable,
            value: null,
          },
          cohortSize: 2,
          locPerDollar: {
            state: BranchMetricAvailability.Unavailable,
            value: null,
          },
          medianPrSize: {
            state: BranchMetricAvailability.Unavailable,
            value: null,
          },
          phaseCoverage: { completeness: "complete", subtotalUsd: 50 },
        });
        await expect(locPerDollarValue(page)).toHaveText("No data", {
          timeout: 30_000,
        });

        await clickDesktopDateRange(page, FINITE_RANGE_LABEL);
        await expect(
          visibleBranchNameCells(page, branches.older.name)
        ).toHaveCount(0);
        await assertCanonicalBranchRow(page, branches.recent);
        await expect(locPerDollarValue(page)).toHaveText("No data", {
          timeout: 30_000,
        });

        await page
          .getByRole("link", { name: branches.recent.name })
          .first()
          .click();
        await expect(
          page.getByRole("heading", { name: branches.recent.name })
        ).toBeVisible({ timeout: 30_000 });
        await page
          .getByRole("tab", {
            exact: true,
            name: ARTIFACT_DETAIL_TAB_LABELS[ArtifactDetailTab.Sessions],
          })
          .click();
        const timeline = page.locator("section.bq-act");
        await expect(
          timeline.getByText("$50.00", { exact: true }).first()
        ).toBeVisible();
        await expect(
          timeline.getByText("$100.00", { exact: true })
        ).toHaveCount(0);

        await page.screenshot({
          fullPage: true,
          path: test.info().outputPath("value-per-dollar-card-e2e.png"),
        });

        expect(pageErrors).toEqual([]);
      } finally {
        await cleanup();
      }
    } finally {
      fs.rmSync(userDataDir, { force: true, recursive: true });
      fs.rmSync(claudeHome, { force: true, recursive: true });
      fs.rmSync(codexHome, { force: true, recursive: true });
    }
  });
});

function visibleBranchNameCells(page: Page, branchName: string) {
  return page.getByText(branchName).locator("visible=true");
}

function locPerDollarValue(page: Page) {
  return metricCardValue(page, expectations.locPerDollarLabel);
}

function readCanonicalMetricSnapshot(page: Page) {
  return page.evaluate(async () => {
    const desktopApi = Reflect.get(
      new Object(globalThis.window),
      "desktopApi"
    ) as
      | {
          branchesApi?: {
            analytics?: (query: object) => Promise<{
              canonicalMetrics?: {
                cohortSize?: number;
                aiSpendUsd?: {
                  current?: { state: string; value: number | null };
                };
                locPerDollar?: {
                  current?: { state: string; value: number | null };
                };
                medianPrSize?: {
                  current?: { state: string; value: number | null };
                };
              };
            }>;
            detail?: (id: string) => Promise<{
              phaseAttribution?: { coverage?: unknown };
            } | null>;
            list?: (query: object) => Promise<{ items?: { id: string }[] }>;
          };
        }
      | undefined;
    const analytics = await desktopApi?.branchesApi?.analytics?.({});
    const list = await desktopApi?.branchesApi?.list?.({});
    const detail = list?.items?.[0]?.id
      ? await desktopApi?.branchesApi?.detail?.(list.items[0].id)
      : null;
    const metrics = analytics?.canonicalMetrics;
    return {
      cohortSize: metrics?.cohortSize,
      aiSpendUsd: metrics?.aiSpendUsd?.current,
      locPerDollar: metrics?.locPerDollar?.current,
      medianPrSize: metrics?.medianPrSize?.current,
      phaseCoverage: detail?.phaseAttribution?.coverage,
    };
  });
}

function metricCardValue(page: Page, label: string) {
  return page
    .locator(`${CARD_SELECTOR}:visible`)
    .filter({ hasText: label })
    .first()
    .locator(CARD_VALUE_SELECTOR);
}

async function assertCanonicalBranchRow(
  page: Page,
  branch: (typeof branches)[keyof typeof branches]
): Promise<void> {
  const row = page
    .locator("div.grid.h-11:visible")
    .filter({ hasText: branch.name })
    .first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(
    row
      .locator(
        `a[href="https://github.com/${repoFullName}/pull/${branch.prNumber}"]`
      )
      .locator("span")
      .first()
  ).toHaveText(`${repoDisplayName}#${branch.prNumber}`);
  await expect(
    row.locator(`a[aria-label="${repoFullName} repository on GitHub"]`)
  ).toBeVisible();
  await expect(row).toContainText(branch.lastActiveLabel);
}
