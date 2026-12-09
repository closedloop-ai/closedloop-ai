import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  clickDesktopDateRange,
  DesktopDateRangeLabel,
  gotoNav,
  launchDesktopApp,
} from "./helpers/desktop-app";
import {
  applyDesktopSeedPragmas,
  openSeedClient,
} from "./helpers/desktop-seed-core";
import {
  seedSessionActivitySegments,
  seedSessionTokenEvents,
  waitForActivitySegmentsSchema,
  waitForActivityTokenEventsSchema,
} from "./helpers/seed-activity-segments";
import {
  type BranchDetailsSeed,
  seedBranchDetails,
} from "./helpers/seed-branch-details-db";
import {
  pricedTokenUsageBatchItem,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";

const SEED: BranchDetailsSeed = {
  repoFullName: "acme/web",
  branchName: "iss-6949-attributed-cost-e2e",
  sessionId: "iss-6949-attributed-cost-e2e-session",
  mergedPullRequest: {
    number: 6949,
    title: "Reconcile the Branch cost breakdown",
    mergedAt: "2026-08-04T15:00:00.000Z",
  },
  activePullRequest: {
    number: 6950,
    title: "Follow-up review cycle",
    openedAt: "2026-08-05T16:00:00.000Z",
  },
};

const ATTRIBUTED_COST_USD = 24;
const ROLLUP_COST_USD = 8;

const SEGMENT_START_MS = Date.parse("2026-08-04T12:00:00.000Z");
const SEGMENT_END_MS = Date.parse("2026-08-04T12:30:00.000Z");

const MERGED_PR_OPENED_AT = "2026-08-04T10:00:00.000Z";
const BRANCH_WRITE_RELATION = "created";
const BRANCH_WRITE_AT = new Date(
  SEGMENT_START_MS + 15 * 60 * 1000
).toISOString();

const COST_BREAKDOWN_TITLE = "Cost breakdown";
const ATTRIBUTED_TOTAL_TEXT = "$24.00";
const ROLLUP_RESIDUE_TEXT = "$8.00";
const PARTIAL_ROWS_DISCLOSURE =
  "* Calculated from available data. Some qualifying values are unavailable, so this number is incomplete.";
const UNAVAILABLE_COST_DISCLOSURE =
  "* Calculated from available qualifying Session costs. Activity with unavailable cost is excluded.";

test.describe("ISS-6949 Branch detail cost breakdown", () => {
  test("header shows the attributed cost, not the phase-rollup residue", async () => {
    test.setTimeout(180_000);

    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-iss6949-claude-")
    );
    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-iss6949-codex-")
    );
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-iss6949-udd-")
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
      await waitForActivitySegmentsSchema(userDataDir);
      await waitForActivityTokenEventsSchema(userDataDir);
      await first.cleanup();

      await seedBranchDetails(userDataDir, SEED);
      await anchorPhaseEvidenceToSegment(userDataDir, SEED.sessionId);
      await topUpSessionTokenUsage(
        userDataDir,
        SEED.sessionId,
        ATTRIBUTED_COST_USD
      );
      await seedSessionActivitySegments(userDataDir, SEED.sessionId, [
        {
          phase: "implement",
          startMs: SEGMENT_START_MS,
          endMs: SEGMENT_END_MS,
        },
      ]);
      await seedSessionTokenEvents(userDataDir, SEED.sessionId, [
        {
          createdAt: new Date(SEGMENT_START_MS + 60_000).toISOString(),
          costUsd: ROLLUP_COST_USD,
        },
      ]);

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
        await clickDesktopDateRange(page, DesktopDateRangeLabel.AllTime);

        const branchLink = page
          .locator('a[href^="#/branches/"]')
          .filter({ hasText: SEED.branchName });
        await expect(branchLink).toBeVisible({ timeout: 30_000 });
        await branchLink.click();
        await expect(
          page.locator("header").getByText(SEED.branchName, { exact: true })
        ).toBeVisible({ timeout: 30_000 });

        const card = page.locator(".bq-costbd:visible").first();
        await expect(card.getByText(COST_BREAKDOWN_TITLE)).toBeVisible({
          timeout: 30_000,
        });
        const total = card.locator(".bq-sec-count");
        await expect(total).toHaveText(ATTRIBUTED_TOTAL_TEXT, {
          timeout: 30_000,
        });
        await expect(total).not.toHaveText(ROLLUP_RESIDUE_TEXT);

        await expect(
          card.getByText(PARTIAL_ROWS_DISCLOSURE, { exact: true })
        ).toBeVisible({ timeout: 30_000 });
        await expect(
          card.getByText(UNAVAILABLE_COST_DISCLOSURE, { exact: true })
        ).toHaveCount(0);

        await page.screenshot({
          fullPage: true,
          path: test.info().outputPath("iss-6949-cost-breakdown.png"),
        });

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

async function anchorPhaseEvidenceToSegment(
  userDataDir: string,
  sessionId: string
): Promise<void> {
  const client = openSeedClient(userDataDir);
  try {
    await applyDesktopSeedPragmas(client);
    await client.batch(
      [
        {
          sql: "UPDATE pull_requests SET opened_at = ? WHERE id = ?",
          args: [MERGED_PR_OPENED_AT, `pr-${sessionId}`],
        },
        {
          sql: "UPDATE session_artifact_links SET relation = ?, observed_at = ? WHERE id = ?",
          args: [BRANCH_WRITE_RELATION, BRANCH_WRITE_AT, `link-${sessionId}`],
        },
      ],
      "write"
    );
    await client.execute("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    client.close();
  }
}

async function topUpSessionTokenUsage(
  userDataDir: string,
  sessionId: string,
  costUsd: number
): Promise<void> {
  const client = openSeedClient(userDataDir);
  try {
    await applyDesktopSeedPragmas(client);
    await client.batch(
      [pricedTokenUsageBatchItem(sessionId, costUsd)],
      "write"
    );
    await client.execute("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    client.close();
  }
}
