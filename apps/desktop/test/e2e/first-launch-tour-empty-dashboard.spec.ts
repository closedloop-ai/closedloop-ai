import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { dashboardOnboardedStorageKey } from "../../src/renderer/components/dashboard/dashboard-storage-keys";
import { DASHBOARD_TOUR_EMPTY_HOLD_MARK } from "../../src/renderer/components/dashboard/tour/tour-arm-witness";
import { DASHBOARD_HEADING } from "./helpers/dashboard-header-copy";
import { gotoNav, launchDesktopApp } from "./helpers/desktop-app";
import { insightsTrendSeedIso } from "./helpers/insights-trend-seed";
import {
  seedSessionsList,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";

const TOUR_FIRST_STEP_TITLE = "Start with the headline metrics";
const TOUR_BLOCKER_SELECTOR = 'button[aria-label="Skip tour"]';
const DASHBOARD_EMPTY_TEXT = "No agent sessions yet";
const PROMOTED_SKELETON_ACTIVITY_EMPTY = "No activity yet";
const PROMOTED_SKELETON_PR_THROUGHPUT = "PR throughput";
const DASHBOARD_EMPTY_LOCAL_DESCRIPTION =
  "Start using Claude Code, Codex, Cursor, Copilot, or OpenCode on this Mac and your sessions will appear here automatically — computed locally, nothing uploaded.";
const SEEDED_SESSION_ID = "iss-9992-second-launch-session";
const STEP_BUDGET_MS = 30_000;
const ARM_BUDGET_MS = 90_000;
const TOUR_OPEN_SELECTOR = TOUR_BLOCKER_SELECTOR;

test("ISS-9992: an empty first launch keeps its tour for the launch that has rows", async () => {
  test.setTimeout(360_000);

  const homes = createHarnessHomes();
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-iss9992-empty-tour-")
  );

  try {
    const empty = await launchDesktopApp({
      env: homes.env,
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await gotoNav(empty.page, "dashboard");
      await expect(
        empty.page.getByRole("heading", {
          exact: true,
          level: 1,
          name: DASHBOARD_HEADING,
        })
      ).toBeVisible({ timeout: STEP_BUDGET_MS });

      await observeTourOpens(empty.page);

      const dateRange = empty.page.getByRole("radiogroup", {
        name: "Date range",
      });
      await expect(dateRange).toBeVisible({ timeout: 15_000 });
      await expect(
        dateRange.getByRole("radio", {
          exact: true,
          name: "Last 90 days",
        })
      ).toBeVisible();

      await expect(empty.page.getByText(DASHBOARD_EMPTY_TEXT)).toBeVisible({
        timeout: STEP_BUDGET_MS,
      });
      await expect(empty.page.getByText(ANALYZING_LOCALLY_TEXT)).toHaveCount(0);
      await expect(
        empty.page.getByText(REMOVED_COMPUTED_BADGE_TEXT)
      ).toHaveCount(0);
      await expect(
        empty.page.getByText(PROMOTED_SKELETON_ACTIVITY_EMPTY)
      ).toBeVisible({ timeout: STEP_BUDGET_MS });
      await expect(
        empty.page.getByText(PROMOTED_SKELETON_PR_THROUGHPUT)
      ).toBeVisible({ timeout: STEP_BUDGET_MS });
      await expect(
        empty.page.getByText(DASHBOARD_EMPTY_LOCAL_DESCRIPTION, { exact: true })
      ).toBeVisible({ timeout: STEP_BUDGET_MS });
      await expect(empty.page.locator("[data-tour]")).toHaveCount(0);
      await expect(empty.page.locator("[data-tour-btn]")).toHaveCount(0);

      await empty.page.waitForFunction(
        (mark) => performance.getEntriesByName(mark, "mark").length === 1,
        DASHBOARD_TOUR_EMPTY_HOLD_MARK,
        { timeout: STEP_BUDGET_MS }
      );

      expect(await readTourOpens(empty.page)).toEqual({
        firstOpenMs: null,
        opens: 0,
      });
      await expect(empty.page.locator(TOUR_BLOCKER_SELECTOR)).toHaveCount(0);
      await expect(empty.page.getByText(DASHBOARD_EMPTY_TEXT)).toBeVisible();
      expect(await readOnboardedLatch(empty.page)).toBeNull();
      expect(empty.pageErrors).toEqual([]);

      await waitForBranchesSchema(userDataDir);
    } finally {
      await empty.cleanup();
    }

    await seedSessionsList(userDataDir, [
      {
        sessionId: SEEDED_SESSION_ID,
        at: insightsTrendSeedIso(),
        name: "ISS-9992 second-launch seed",
      },
    ]);

    const populated = await launchDesktopApp({
      env: homes.env,
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await gotoNav(populated.page, "dashboard");
      await expect(
        populated.page.getByRole("heading", {
          exact: true,
          level: 1,
          name: DASHBOARD_HEADING,
        })
      ).toBeVisible({ timeout: STEP_BUDGET_MS });

      await expect(
        populated.page.getByRole("dialog", { name: TOUR_FIRST_STEP_TITLE })
      ).toBeVisible({ timeout: ARM_BUDGET_MS });
      await expect(populated.page.getByText(DASHBOARD_EMPTY_TEXT)).toHaveCount(
        0
      );
      await expect
        .poll(() => readOnboardedLatch(populated.page), {
          message: "the arm writes the first-launch latch as it opens the tour",
          timeout: STEP_BUDGET_MS,
        })
        .toBe("1");
    } finally {
      await populated.cleanup();
    }
  } finally {
    removeDirs([userDataDir, ...homes.dirs]);
  }
});

function createHarnessHomes(): {
  env: Record<string, string>;
  dirs: string[];
} {
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-iss9992-claude-")
  );
  const codexHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-iss9992-codex-")
  );
  return {
    env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
    dirs: [claudeHome, codexHome],
  };
}

function removeDirs(dirs: string[]): void {
  for (const dir of dirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function readOnboardedLatch(page: Page): Promise<string | null> {
  return page.evaluate(
    (key) => localStorage.getItem(key),
    dashboardOnboardedStorageKey
  );
}

declare global {
  // biome-ignore lint/style/useConsistentTypeDefinitions: a global `Window` augmentation has to be an interface — a type alias cannot merge with the DOM declaration.
  interface Window {
    iss9992TourOpens?: TourOpenRecord;
  }
}

type TourOpenRecord = { opens: number; firstOpenMs: number | null };

async function observeTourOpens(page: Page): Promise<void> {
  await page.evaluate((selector) => {
    const record: TourOpenRecord = { firstOpenMs: null, opens: 0 };
    window.iss9992TourOpens = record;
    const start = performance.now();
    const note = () => {
      record.opens += 1;
      record.firstOpenMs ??= Math.round(performance.now() - start);
    };
    let present = document.querySelector(selector) !== null;
    if (present) {
      note();
    }
    const observer = new MutationObserver((entries) => {
      const added = entries.some((entry) =>
        Array.from(entry.addedNodes).some(
          (node) =>
            node instanceof Element &&
            (node.matches(selector) || node.querySelector(selector) !== null)
        )
      );
      if (added) {
        note();
        present = true;
        return;
      }
      const now = document.querySelector(selector) !== null;
      if (now && !present) {
        note();
      }
      present = now;
    });
    observer.observe(document.body, {
      attributes: true,
      childList: true,
      subtree: true,
    });
  }, TOUR_OPEN_SELECTOR);
}

function readTourOpens(page: Page): Promise<TourOpenRecord | null> {
  return page.evaluate(() => window.iss9992TourOpens ?? null);
}

const REMOVED_COMPUTED_BADGE_TEXT = "Computed on this device";
const ANALYZING_LOCALLY_TEXT = /Analyzing locally/;
