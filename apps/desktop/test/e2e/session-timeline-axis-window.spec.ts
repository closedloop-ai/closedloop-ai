import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { gotoHash, launchDesktopApp } from "./helpers/desktop-app";
import {
  type ActivitySegmentSeed,
  seedSessionActivitySegments,
  waitForActivitySegmentsSchema,
} from "./helpers/seed-activity-segments";
import {
  seedSessionsList,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";

const SESSION_ID = "iss-4833-stale-end-session";
const SESSION_NAME = "iss-4833 stale end session";

const HOUR_MS = 3_600_000;
const NOW_MS = Math.floor(Date.now() / 1000) * 1000;
const SESSION_AT_MS = NOW_MS - 5 * HOUR_MS;
const LAST_ACTIVITY_MS = NOW_MS;
const TILING_START_MS = NOW_MS - 4 * HOUR_MS;
const WORK_END_MS = NOW_MS - HOUR_MS;
const TILING_END_MS = WORK_END_MS + 30 * 60_000;

const PRIOR_AXIS_TOTAL = "0s";
const RECONCILED_AXIS_TOTAL = "4h 30m";

const SEGMENTS: ActivitySegmentSeed[] = [
  {
    confidence: 0.9,
    endMs: WORK_END_MS,
    evidenceLayers: ["structural"],
    phase: "implement",
    startMs: TILING_START_MS,
  },
  {
    confidence: 0.9,
    endMs: TILING_END_MS,
    evidenceLayers: ["structural"],
    phase: "idle",
    startMs: WORK_END_MS,
  },
];

const AXIS_TOTAL_SELECTOR = ".sd3-act-axis > span:nth-child(2)";
const SESSION_TITLE_SELECTOR = ".sd3-head h1";
const MOUNT_TIMEOUT_MS = 30_000;

test.describe("Session Timeline axis window (ISS-4833 desktop adapter)", () => {
  test("the axis anchors on the plotted window, not the stale lifecycle end", async () => {
    test.setTimeout(240_000);

    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-axis-window-claude-")
    );
    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-axis-window-codex-")
    );
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-axis-window-udd-")
    );
    const env = { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome };

    try {
      const first = await launchDesktopApp({
        env,
        keepUserDataDir: true,
        userDataDir,
      });
      try {
        await waitForBranchesSchema(userDataDir);
        await waitForActivitySegmentsSchema(userDataDir);
      } finally {
        await first.cleanup();
      }

      await seedSessionsList(userDataDir, [
        {
          at: new Date(SESSION_AT_MS).toISOString(),
          estimatedCost: 4.82,
          lastActivityAt: new Date(LAST_ACTIVITY_MS).toISOString(),
          name: SESSION_NAME,
          sessionId: SESSION_ID,
        },
      ]);
      await seedSessionActivitySegments(userDataDir, SESSION_ID, SEGMENTS);

      await assertAxisTotal(env, userDataDir, RECONCILED_AXIS_TOTAL);

      expect(PRIOR_AXIS_TOTAL).not.toBe(RECONCILED_AXIS_TOTAL);
    } finally {
      fs.rmSync(claudeHome, { force: true, recursive: true });
      fs.rmSync(codexHome, { force: true, recursive: true });
      fs.rmSync(userDataDir, { force: true, recursive: true });
    }
  });
});

async function assertAxisTotal(
  env: Record<string, string>,
  userDataDir: string,
  expectedTotal: string
): Promise<void> {
  const { page, pageErrors, cleanup } = await launchDesktopApp({
    env,
    keepUserDataDir: true,
    userDataDir,
  });
  try {
    await openSessionDetail(page);
    await expect(page.locator(AXIS_TOTAL_SELECTOR)).toHaveText(
      new RegExp(`${expectedTotal}$`),
      { timeout: MOUNT_TIMEOUT_MS }
    );
    expect(pageErrors).toEqual([]);
  } finally {
    await cleanup();
  }
}

async function openSessionDetail(page: Page): Promise<void> {
  await gotoHash(page, `/sessions/${SESSION_ID}`);
  await expect(page.locator(SESSION_TITLE_SELECTOR)).toHaveText(SESSION_NAME, {
    timeout: MOUNT_TIMEOUT_MS,
  });
  await expect(page.locator(".sd3-act-axis")).toBeVisible({
    timeout: MOUNT_TIMEOUT_MS,
  });
}
