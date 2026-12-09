import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { SESSION_STATUS } from "@repo/api/src/types/session-status.ts";
import { agentsLastVisitedKey } from "@repo/app/agents/lib/agents-activity-storage-key.ts";
import {
  dashboardOnboardedStorageKey,
  dashboardTourSeenStorageKey,
} from "../../src/renderer/components/dashboard/dashboard-storage-keys";
import { gotoNav, launchDesktopApp } from "./helpers/desktop-app";
import {
  type SessionListSeed,
  seedSessionsList,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";

const DESKTOP_VIEWPORT = { height: 900, width: 1380 };

const BADGE_TIMEOUT_MS = 30_000;

const ANY_BADGE_NAME = /recently finished session/;

const AGENTS_NAV_LINK_NAME =
  /^Agents(?:\s+\d+\s+recently finished sessions?)?$/;

const MARKER_KEY = agentsLastVisitedKey(null);

const DAY_MS = 24 * 60 * 60 * 1000;

const SEEDED_SESSION_COUNT = 3;

const SETTLE_SESSION_NAME = "ISS-8533 finished session 1";

function sessionSeeds(endedAt: string): SessionListSeed[] {
  return Array.from({ length: SEEDED_SESSION_COUNT }, (_, index) => ({
    sessionId: `iss-8533-session-${index + 1}`,
    name: `ISS-8533 finished session ${index + 1}`,
    status: SESSION_STATUS.INACTIVE,
    at: endedAt,
    endedAt,
  }));
}

async function bootSeededProfile(
  storedMarkerBytes: string,
  run: (page: Page) => Promise<void>
): Promise<void> {
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-iss8533-udd-")
  );
  const endedAt = new Date(Date.now() - 2 * DAY_MS).toISOString();

  try {
    const first = await launchDesktopApp({
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await waitForBranchesSchema(userDataDir);
      await first.page.evaluate(
        ([onboardedKey, tourSeenKey, markerKey, markerBytes]) => {
          localStorage.setItem(onboardedKey, "1");
          localStorage.setItem(tourSeenKey, "1");
          localStorage.setItem(markerKey, markerBytes);
        },
        [
          dashboardOnboardedStorageKey,
          dashboardTourSeenStorageKey,
          MARKER_KEY,
          storedMarkerBytes,
        ]
      );
    } finally {
      await first.cleanup();
    }

    await seedSessionsList(userDataDir, sessionSeeds(endedAt));

    const second = await launchDesktopApp({
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await second.page.setViewportSize(DESKTOP_VIEWPORT);
      await gotoNav(second.page, "dashboard");
      await expect(
        second.page.getByRole("link", { name: AGENTS_NAV_LINK_NAME })
      ).toBeVisible({ timeout: BADGE_TIMEOUT_MS });
      await run(second.page);
    } finally {
      await second.cleanup();
    }
  } finally {
    fs.rmSync(userDataDir, { force: true, recursive: true });
  }
}

async function waitForLocalSessionReadSettled(page: Page): Promise<void> {
  await expect(page.getByText(SETTLE_SESSION_NAME).first()).toBeVisible({
    timeout: BADGE_TIMEOUT_MS,
  });
}

function badge(page: Page) {
  return page.getByRole("status", {
    name: `${SEEDED_SESSION_COUNT} recently finished sessions`,
  });
}

function anyBadge(page: Page) {
  return page.getByRole("status", { name: ANY_BADGE_NAME });
}

test.describe("Agents sidebar badge — an unusable marker is an absent marker", () => {
  test("CONTROL: a canonical ISO marker counts the seeded finished sessions", async () => {
    test.setTimeout(300_000);
    const marker = new Date(Date.now() - 5 * DAY_MS).toISOString();

    await bootSeededProfile(JSON.stringify(marker), async (page) => {
      await expect(badge(page)).toBeVisible({ timeout: BADGE_TIMEOUT_MS });
    });
  });

  test("RED: a bare epoch NUMBER hides the badge instead of counting everything", async () => {
    test.setTimeout(300_000);
    const marker = String(Date.now() - 5 * DAY_MS);

    await bootSeededProfile(marker, async (page) => {
      await waitForLocalSessionReadSettled(page);
      await expect(anyBadge(page)).toHaveCount(0);
      await expect(badge(page)).toHaveCount(0);
    });
  });

  test("RED: a DATE-ONLY marker hides the badge instead of bounding on midnight", async () => {
    test.setTimeout(300_000);
    const marker = new Date(Date.now() - 30 * DAY_MS)
      .toISOString()
      .slice(0, "YYYY-MM-DD".length);

    await bootSeededProfile(JSON.stringify(marker), async (page) => {
      await waitForLocalSessionReadSettled(page);
      await expect(anyBadge(page)).toHaveCount(0);
      await expect(badge(page)).toHaveCount(0);
    });
  });
});
