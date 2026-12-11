import { expect, type Page, test } from "@playwright/test";
import { DashboardTourAnchor } from "@repo/app/insights/components/overview/dashboard-tour-anchors.ts";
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
  applyDesktopBusyTimeout,
  applyDesktopSeedPragmas,
  openSeedClient,
} from "./helpers/desktop-seed-core";
import { insightsTrendSeedAt } from "./helpers/insights-trend-seed";
import {
  seedSessionsList,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";
import {
  cleanupSeededSessionsDirs,
  makeSeededSessionsDirs,
  seededSessionsEnv,
} from "./helpers/seeded-sessions-list";

const SESSION_ID = "iss-9864-legacy-agent-turns-past-100";
const AGENT_TURNS = 150;
const HUMAN_TURNS = 1;
const ACTIVITY_ROW = `[data-tour="${DashboardTourAnchor.Activity}"]`;
const HEAL_TIMEOUT_MS = 60_000;
const RENDER_TIMEOUT_MS = 45_000;

function seedHourStart(): Date {
  const at = insightsTrendSeedAt();
  at.setUTCMinutes(0, 0, 0);
  return at;
}

function legacyMetadata(hourStart: Date): string {
  const messages = Array.from({ length: AGENT_TURNS }, (_, index) => ({
    role: "assistant",
    timestamp: new Date(hourStart.getTime() + (index + 1) * 1000).toISOString(),
  }));
  messages.push({ role: "human", timestamp: hourStart.toISOString() });
  return JSON.stringify({ entrypoint: "codex-tui", messages, tokenSeries: [] });
}

async function seedLegacyMetadata(
  userDataDir: string,
  metadata: string
): Promise<void> {
  const client = openSeedClient(userDataDir);
  try {
    await applyDesktopSeedPragmas(client);
    await client.execute({
      sql: "UPDATE sessions SET metadata = ? WHERE id = ?",
      args: [metadata, SESSION_ID],
    });
    await client.execute("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    client.close();
  }
}

async function storedAgentTurns(userDataDir: string): Promise<number> {
  const client = openSeedClient(userDataDir);
  try {
    await applyDesktopBusyTimeout(client);
    const rs = await client.execute({
      sql: `SELECT COALESCE(SUM(turn_count), 0) AS n
              FROM session_turn_bucket
             WHERE session_id = ? AND turn_kind = 'agent'`,
      args: [SESSION_ID],
    });
    return Number(rs.rows[0]?.n ?? 0);
  } finally {
    client.close();
  }
}

async function openDashboard(page: Page): Promise<void> {
  await gotoNav(page, "dashboard");
  await expect(
    page.getByRole("heading", {
      exact: true,
      level: 1,
      name: DASHBOARD_HEADING,
    })
  ).toBeVisible({ timeout: 30_000 });
  await clickDesktopDateRange(page, DesktopDateRangeLabel.AllTime);
}

async function expectHeatmapCell(
  page: Page,
  mode: "Both" | "Agent" | "Human",
  turns: number
): Promise<void> {
  await page.locator(`${ACTIVITY_ROW} [aria-label="${mode}"]`).click();
  await expect(
    page.locator(`${ACTIVITY_ROW} [title$="· ${turns} turns"]`)
  ).toHaveCount(1, { timeout: RENDER_TIMEOUT_MS });
}

test.describe("Dashboard legacy agent turns past 100 (ISS-9864)", () => {
  test("paints all 150 agent turns of a token-event-less session on the Event Activity heatmap", async () => {
    test.setTimeout(300_000);

    const dirs = makeSeededSessionsDirs("desktop-iss9864");
    const hourStart = seedHourStart();

    try {
      const first = await launchDesktopApp({
        env: seededSessionsEnv(dirs),
        keepUserDataDir: true,
        userDataDir: dirs.userDataDir,
      });
      try {
        await waitForBranchesSchema(dirs.userDataDir);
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

      await seedSessionsList(dirs.userDataDir, [
        {
          sessionId: SESSION_ID,
          at: hourStart.toISOString(),
          name: "ISS-9864 legacy agent turns seed",
        },
      ]);
      await seedLegacyMetadata(dirs.userDataDir, legacyMetadata(hourStart));

      const launched = await launchDesktopApp({
        env: seededSessionsEnv(dirs),
        keepUserDataDir: true,
        userDataDir: dirs.userDataDir,
      });
      try {
        await expect
          .poll(() => storedAgentTurns(dirs.userDataDir), {
            timeout: HEAL_TIMEOUT_MS,
          })
          .toBe(AGENT_TURNS);

        await openDashboard(launched.page);
        await expectHeatmapCell(launched.page, "Agent", AGENT_TURNS);
        await expectHeatmapCell(launched.page, "Human", HUMAN_TURNS);
        await expectHeatmapCell(
          launched.page,
          "Both",
          AGENT_TURNS + HUMAN_TURNS
        );

        expect(launched.pageErrors).toEqual([]);
      } finally {
        await launched.cleanup();
      }
    } finally {
      cleanupSeededSessionsDirs(dirs);
    }
  });
});
