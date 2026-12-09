import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import {
  LOC_METRIC_DEFINITION,
  LocMetricDefinitionId,
} from "@repo/api/src/types/loc-metric-definitions.ts";
import { automaticReason } from "@repo/app/shared/lib/details-lock-copy.ts";
import { isolatedHarnessHomes } from "../helpers/isolated-harness-homes";
import {
  gotoHash,
  launchDesktopApp,
  openSessionDetails,
} from "./helpers/desktop-app";
import { waitForBranchesSchema } from "./helpers/seed-branches-db";
import {
  type SessionDetailLocPerDollarSeed,
  seedSessionDetailLocPerDollarBranch,
} from "./helpers/seed-loc-per-dollar-db";

const LOC_PER_DOLLAR_LABEL =
  LOC_METRIC_DEFINITION[LocMetricDefinitionId.SessionDetailMergedLoc]
    .canonicalLabel;

const FLOORED_RENDERED = "0.00";

const NOT_APPLICABLE_RENDERED = "—";

const SESSION_TITLE_SELECTOR = ".sd3-head h1";
const MOUNT_TIMEOUT_MS = 30_000;

const PRICED_COST_USD = 5;
const PRICED_SEED: SessionDetailLocPerDollarSeed = {
  branchName: "iss-9964-priced-desktop",
  costUsd: PRICED_COST_USD,
  repoFullName: "acme/web",
  sessionId: "iss-9964-session-detail-loc-per-dollar-priced",
};

test.describe("Session detail LOC/$ property (ISS-4667)", () => {
  test("session detail withholds LOC/$ on a PRICED local-only session, because the merged numerator is not knowable", async () => {
    test.setTimeout(180_000);

    await withSeededSessionDetail(
      PRICED_SEED,
      "desktop-session-loc-per-dollar-priced",
      async ({ page, pageErrors, details }) => {
        const value = locPerDollarValue(details);
        await expect(value).toBeVisible();

        await expect(value).toHaveText(
          `${NOT_APPLICABLE_RENDERED}${automaticReason}`
        );
        await expect(value).not.toContainText(FLOORED_RENDERED);

        await page.screenshot({
          fullPage: true,
          path: test
            .info()
            .outputPath("session-detail-loc-per-dollar-priced.png"),
        });
        expect(pageErrors).toEqual([]);
      }
    );
  });
});

type SessionDetailScenario = {
  page: Page;

  pageErrors: Error[];
  details: Locator;
};

async function withSeededSessionDetail(
  seed: SessionDetailLocPerDollarSeed,
  tmpPrefix: string,
  run: (scenario: SessionDetailScenario) => Promise<void>
): Promise<void> {
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), `${tmpPrefix}-claude-`)
  );
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), `${tmpPrefix}-udd-`)
  );

  const harnessHomesRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), `${tmpPrefix}-homes-`)
  );
  const env = {
    ...isolatedHarnessHomes(harnessHomesRoot),

    CLAUDE_HOME: claudeHome,
  };

  try {
    const first = await launchDesktopApp({
      env,
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await waitForBranchesSchema(userDataDir);

      expect(first.pageErrors).toEqual([]);
    } finally {
      await first.cleanup();
    }

    await seedSessionDetailLocPerDollarBranch(userDataDir, seed);

    const { page, pageErrors, cleanup } = await launchDesktopApp({
      env,
      keepUserDataDir: true,
      userDataDir,
    });

    try {
      await gotoHash(page, `/sessions/${seed.sessionId}`);
      await expect(page.locator(SESSION_TITLE_SELECTOR)).toHaveText(
        seed.sessionId,
        { timeout: MOUNT_TIMEOUT_MS }
      );

      const details = await openSessionDetails(page);
      await run({ details, page, pageErrors });
    } finally {
      await cleanup();
    }
  } finally {
    fs.rmSync(userDataDir, { force: true, recursive: true });
    fs.rmSync(claudeHome, { force: true, recursive: true });
    fs.rmSync(harnessHomesRoot, { force: true, recursive: true });
  }
}

function locPerDollarValue(details: Locator): Locator {
  return details
    .getByRole("group", { exact: true, name: LOC_PER_DOLLAR_LABEL })
    .locator(":scope > div")
    .nth(1);
}
