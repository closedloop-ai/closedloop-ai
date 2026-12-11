import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import {
  gotoHash,
  launchDesktopApp,
  seedDesktopFeatureFlags,
} from "./helpers/desktop-app";
import {
  seedSessionsList,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";

const SYNTHESIZED_COST_FLAG_KEY = "session-timeline-synthesized-cost";

const SYNTHESIZED_COST_LEGEND =
  "Cost over time wasn't recorded for this session; taller bars saw more activity.";

const SESSION_ID = "iss-5566-synthesized-cost-session";
const SESSION_NAME = "iss-5566 synthesized cost session";

const HOUR_MS = 3_600_000;
const NOW_MS = Math.floor(Date.now() / 1000) * 1000;
const STARTED_AT_MS = NOW_MS - 2 * HOUR_MS;
const ENDED_AT_MS = STARTED_AT_MS - HOUR_MS;
const ACTIVITY_EVENT_AT_MS = STARTED_AT_MS + 20 * 60_000;

const BAR_SELECTOR = ".sd3-bars2 .sd3-bar2";
const BAR_LABEL_SELECTOR = ".sd3-bars2-lbls .sd3-bar2-lbl";
const BAR_STACK_SELECTOR = ".sd3-bars2 .sd3-bar2 i";
const LEGEND_GROUP_SELECTOR = ".sd3-actbar dl";
const LEGEND_BARS_LABEL = "Bars";
const SYNTHESIZED_BAR_SELECTOR = ".sd3-bars2 .sd3-bar2.synthesized";
const SESSION_TITLE_SELECTOR = ".sd3-head h1";
const WIDE_VIEWPORT = { height: 1170, width: 2048 } as const;
const MOUNT_TIMEOUT_MS = 30_000;

test.describe("Session Timeline synthesized cost (ISS-5566 desktop adapter)", () => {
  test("withdraws the dollars it never measured, and captions why", async () => {
    test.setTimeout(240_000);

    await withSeededSession(
      { flagOn: true, prefix: "desktop-synth-cost-on" },
      async (page) => {
        await expect(page.locator(BAR_SELECTOR).first()).toBeVisible({
          timeout: MOUNT_TIMEOUT_MS,
        });
        await expect(
          page.locator(SYNTHESIZED_BAR_SELECTOR).first()
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });

        await expect(
          page.locator(BAR_LABEL_SELECTOR).filter({ hasText: "$" })
        ).toHaveCount(0);
        await expect(page.locator(BAR_STACK_SELECTOR)).toHaveCount(0);

        await expect(
          page.locator(LEGEND_GROUP_SELECTOR).filter({
            has: page.getByText(LEGEND_BARS_LABEL, { exact: true }),
          })
        ).toHaveCount(0);

        await expect(
          page.getByText(SYNTHESIZED_COST_LEGEND, { exact: true })
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
      }
    );
  });

  test("still prints those dollars on the same corpus with the gate off", async () => {
    test.setTimeout(240_000);

    await withSeededSession(
      { flagOn: false, prefix: "desktop-synth-cost-off" },
      async (page) => {
        await expect(
          page.locator(BAR_LABEL_SELECTOR).filter({ hasText: "$" }).first()
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
        await expect(page.locator(BAR_STACK_SELECTOR).first()).toBeVisible();

        const barsKey = page.locator(LEGEND_GROUP_SELECTOR).filter({
          has: page.getByText(LEGEND_BARS_LABEL, { exact: true }),
        });
        await expect(barsKey).toHaveCount(1, { timeout: MOUNT_TIMEOUT_MS });
        expect(await barsKey.locator("dd").count()).toBeGreaterThan(0);
        await expect(page.locator(SYNTHESIZED_BAR_SELECTOR)).toHaveCount(0);
        await expect(
          page.getByText(SYNTHESIZED_COST_LEGEND, { exact: true })
        ).toHaveCount(0);
      }
    );
  });
});

async function withSeededSession(
  {
    estimatedCost = 4.82,
    flagOn,
    prefix,
  }: { estimatedCost?: number; flagOn: boolean; prefix: string },
  run: (page: Page) => Promise<void>
): Promise<void> {
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), `${prefix}-claude-`)
  );
  const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-codex-`));
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-udd-`));
  const seedGate = (dir: string) => {
    seedDesktopFeatureFlags(dir, {
      ...(flagOn ? { [SYNTHESIZED_COST_FLAG_KEY]: true } : {}),
    });
  };
  const env = { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome };

  try {
    const first = await launchDesktopApp({
      beforeLaunch: seedGate,
      env,
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await waitForBranchesSchema(userDataDir);
    } finally {
      await first.cleanup();
    }

    await seedSessionsList(userDataDir, [
      {
        activityEventAt: new Date(ACTIVITY_EVENT_AT_MS).toISOString(),
        at: new Date(STARTED_AT_MS).toISOString(),
        endedAt: new Date(ENDED_AT_MS).toISOString(),
        estimatedCost,
        lastActivityAt: new Date(NOW_MS).toISOString(),
        name: SESSION_NAME,
        sessionId: SESSION_ID,
      },
    ]);

    const { page, pageErrors, cleanup } = await launchDesktopApp({
      beforeLaunch: seedGate,
      env,
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await gotoHash(page, `/sessions/${SESSION_ID}`);
      await expect(page.locator(SESSION_TITLE_SELECTOR)).toHaveText(
        SESSION_NAME,
        { timeout: MOUNT_TIMEOUT_MS }
      );
      await page.setViewportSize(WIDE_VIEWPORT);
      await run(page);
      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  } finally {
    fs.rmSync(claudeHome, { force: true, recursive: true });
    fs.rmSync(codexHome, { force: true, recursive: true });
    fs.rmSync(userDataDir, { force: true, recursive: true });
  }
}
