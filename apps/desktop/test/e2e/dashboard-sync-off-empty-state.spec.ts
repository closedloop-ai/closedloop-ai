/**
 * ISS-15114 regression, through the LAUNCHED app: with this device's sync level
 * recorded as Off, a signed-in Dashboard whose cloud Sessions KPI is zero for
 * 7d — while this Mac holds the reader's own sessions in that range — says sync
 * is off and links to the sync settings, instead of "No matching sessions" with
 * "Show all time".
 *
 * The cloud stand-in also answers the viewer-scoped history count with older
 * synced sessions, which is exactly the input that drew the old date-range
 * empty, so the pre-fix build renders "Show all time" here.
 *
 * Prerequisites:
 *   - Build first: `pnpm -C apps/desktop prebuild && pnpm -C apps/desktop build`
 *   - Run via: CODEX_HOME="$(mktemp -d)" pnpm -C apps/desktop test:e2e dashboard-sync-off-empty-state
 */

import fs from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import {
  type AgentSessionListResponse,
  AgentSessionViewerScope,
} from "@repo/api/src/types/agent-session.ts";
import { DataSyncLevel } from "@repo/api/src/types/data-sync-level.ts";
import {
  type AgentsInsightsResponse,
  type DeliveryInsightsResponse,
  InsightsPeriod,
  InsightsScope,
  KpiFormat,
  type TimeSeries,
  type UtilizationInsightsResponse,
} from "@repo/api/src/types/insights.ts";
import {
  SettingsPanelId,
  SettingsPanelIntent,
} from "@repo/api/src/types/settings-panel.ts";
import { InsightsKpiKey } from "@repo/app/insights/lib/kpi-polarity.ts";
import { MY_TASKS_RECENCY_SHOW_ALL_LABEL } from "@repo/app/my-tasks/lib/my-tasks-recency-window.ts";
import { DATA_SYNC_LEVEL_COPY } from "@repo/app/shared/lib/data-sync-copy.ts";
import { sessionListRow } from "../../../../e2e/helpers/sessions-list-fixtures";
import {
  DASHBOARD_SYNC_OFF_ACTION_LABEL,
  DASHBOARD_SYNC_OFF_DESCRIPTION,
} from "../../src/renderer/components/dashboard/dashboard-sync-off-copy.ts";
import type { DesktopApi } from "../../src/renderer/types/desktop-api";
import {
  DesktopAuthStatus,
  SyncObservabilityTier,
} from "../../src/shared/contracts.js";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import {
  AUTHENTICATED_GATEWAY_ID,
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  createAuthenticatedDesktopSessionRecord,
  routeDesktopSessionRefresh,
} from "./helpers/branch-details-authenticated-cloud";
import { DASHBOARD_HEADING } from "./helpers/dashboard-header-copy";
import { expectFixtureInsideDefaultDateWindow } from "./helpers/date-window-fixture-guard";
import {
  activeNavPanel,
  drainedCloudReadReadiness,
  gotoNav,
  seedDesktopSettings,
} from "./helpers/desktop-app";
import {
  applyDesktopSeedPragmas,
  openSeedClient,
} from "./helpers/desktop-seed-core";
import { initializeDesktopProfileSchema } from "./helpers/initialize-desktop-profile-schema";
import { seedSessionsList } from "./helpers/seed-branches-db";
import {
  cleanupSeededSessionsDirs,
  makeSeededSessionsDirs,
  type SeededSessionsDirs,
  seededSessionsEnv,
} from "./helpers/seeded-sessions-list";
import { routeConnectedDevicesRequest } from "./helpers/settings-v2-connected-devices-cloud";

const READ_TIMEOUT_MS = 30_000;
const CLOUD_PROFILE_ID = "iss-15114-sync-off-cloud-profile";
const CLOUD_REQUEST_ORIGIN = "http://127.0.0.1";
const DASHBOARD_NAV = "dashboard";
const SYNC_OFF_TEST_ID = "dashboard-sync-off-empty";
const RANGE_EMPTY_TEST_ID = "dashboard-range-empty";
const OTHER_USER_ID = "iss-15114-other-user";
const SEEDED_SESSION_ID = "iss-15114-local-session";
const OFF_LABEL = DATA_SYNC_LEVEL_COPY[DataSyncLevel.Off].title;

type RecordedCloudRead = { pathname: string; params: URLSearchParams };

test.describe("Dashboard with this device's sync Off (ISS-15114)", () => {
  test("own local sessions in range render the sync-off state and link to sync settings", async () => {
    test.setTimeout(300_000);
    await withSyncOffDashboard(
      AUTHENTICATED_USER_ID,
      async ({ page, cloud, pageErrors }) => {
        await expect
          .poll(() => ownLocalSessionCount(page), { timeout: READ_TIMEOUT_MS })
          .toBeGreaterThan(0);

        const dashboard = activeNavPanel(page, DASHBOARD_NAV);
        const syncOffBody = dashboard.getByTestId(SYNC_OFF_TEST_ID);
        await expect(syncOffBody).toBeVisible({ timeout: READ_TIMEOUT_MS });
        await expect(
          syncOffBody.getByText(DASHBOARD_SYNC_OFF_DESCRIPTION, {
            exact: true,
          })
        ).toBeVisible();
        const syncSettingsLink = syncOffBody.getByRole("link", {
          exact: true,
          name: DASHBOARD_SYNC_OFF_ACTION_LABEL,
        });
        await expect(syncSettingsLink).toBeVisible();

        // The cloud said the reader has older synced history, which is the
        // input the pre-fix page turned into "Show all time".
        expect(viewerSelfHistoryReads(cloud.reads)).not.toHaveLength(0);
        expect(meWeekUtilizationReads(cloud.reads)).not.toHaveLength(0);

        await expect(
          dashboard.getByRole("button", {
            name: MY_TASKS_RECENCY_SHOW_ALL_LABEL,
          })
        ).toHaveCount(0);
        await expect(dashboard.getByTestId(RANGE_EMPTY_TEST_ID)).toHaveCount(0);

        await page.screenshot({
          fullPage: true,
          path: test.info().outputPath("dashboard-sync-off-empty-state.png"),
        });

        await syncSettingsLink.click();

        const settingsShell = page.getByTestId("settings-shell");
        await expect(settingsShell).toBeVisible({ timeout: READ_TIMEOUT_MS });
        await expect
          .poll(() => settingsRouteQuery(page), { timeout: READ_TIMEOUT_MS })
          .toMatchObject({
            intent: SettingsPanelIntent.SyncPolicy,
            panel: SettingsPanelId.ConnectedDevices,
          });
        const syncSection = settingsShell.locator(
          "[data-this-device-sync-policy]"
        );
        await expect(syncSection).toHaveAttribute(
          "data-this-device-sync-recorded",
          "true",
          { timeout: READ_TIMEOUT_MS }
        );
        await expect(
          syncSection.getByRole("radio", { name: OFF_LABEL })
        ).toBeChecked();
        // The sync-policy intent's own effect: the section takes focus.
        await expect(syncSection).toBeFocused();
        expect(pageErrors).toEqual([]);
      }
    );
  });

  test("another account's local sessions keep the date-range empty", async () => {
    test.setTimeout(300_000);
    await withSyncOffDashboard(OTHER_USER_ID, async ({ page, pageErrors }) => {
      const dashboard = activeNavPanel(page, DASHBOARD_NAV);
      const rangeEmpty = dashboard.getByTestId(RANGE_EMPTY_TEST_ID);
      await expect(rangeEmpty).toBeVisible({ timeout: READ_TIMEOUT_MS });
      await expect(
        rangeEmpty.getByRole("button", {
          name: MY_TASKS_RECENCY_SHOW_ALL_LABEL,
        })
      ).toBeVisible();
      expect(await ownLocalSessionCount(page)).toBe(0);
      await expect(dashboard.getByTestId(SYNC_OFF_TEST_ID)).toHaveCount(0);
      expect(pageErrors).toEqual([]);
    });
  });
});

type SyncOffDashboardRun = {
  cloud: SyncOffDashboardCloudServer;
  page: Page;
  pageErrors: Error[];
};

/**
 * One recent local session owned by `sessionOwnerId`, a profile recorded Off
 * for the signed-in org, and the Dashboard opened on the cloud read source.
 */
async function withSyncOffDashboard(
  sessionOwnerId: string,
  run: (context: SyncOffDashboardRun) => Promise<void>
): Promise<void> {
  const dirs = makeSeededSessionsDirs("desktop-iss15114-sync-off");
  const cloud = await startSyncOffDashboardCloudServer();
  try {
    await initializeDesktopProfileSchema(dirs.userDataDir);
    await seedOwnedRecentSession(dirs.userDataDir, sessionOwnerId);

    const { page, pageErrors, cleanup } = await launchSyncOffCloudDashboard(
      dirs,
      cloud.origin
    );
    try {
      await openCloudDashboard(page);
      await run({ cloud, page, pageErrors });
      // Nothing during boot reconciled the recorded Off back up.
      expect(readPersistedSettings(dirs.userDataDir)).toMatchObject({
        dataSyncLevel: DataSyncLevel.Off,
        syncConsentOrganizationId: AUTHENTICATED_ORGANIZATION_ID,
      });
    } finally {
      await cleanup();
    }
  } finally {
    await cloud.close();
    cleanupSeededSessionsDirs(dirs);
  }
}

async function seedOwnedRecentSession(
  userDataDir: string,
  ownerId: string
): Promise<void> {
  const lastActivityAt = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const at = lastActivityAt.toISOString();
  expectFixtureInsideDefaultDateWindow(at, "ISS-15114 local session");
  await seedSessionsList(userDataDir, [
    {
      at,
      lastActivityAt: at,
      name: "ISS-15114 local session",
      sessionId: SEEDED_SESSION_ID,
    },
  ]);
  // Stamped here rather than left to the boot claim, which only adopts
  // unowned rows for the signed-in account and so could never produce the
  // other-account case.
  const client = openSeedClient(userDataDir);
  try {
    await applyDesktopSeedPragmas(client);
    await client.execute({
      args: [ownerId, AUTHENTICATED_ORGANIZATION_ID, SEEDED_SESSION_ID],
      sql: "UPDATE sessions SET user_id = ?, organization_id = ? WHERE id = ?",
    });
    await client.execute("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    client.close();
  }
}

/** The renderer's own all-time local count for the signed-in user. */
function ownLocalSessionCount(page: Page): Promise<number> {
  return page.evaluate(async (userId) => {
    const api = Reflect.get(
      window.desktopApi,
      "agentSessionsApi"
    ) as DesktopApi["agentSessionsApi"];
    const response = await api.list({
      countOnly: true,
      limit: 1,
      userId,
    });
    return response.total;
  }, AUTHENTICATED_USER_ID);
}

async function openCloudDashboard(page: Page): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => window.desktopApi.getDesktopAuthState()), {
      timeout: READ_TIMEOUT_MS,
    })
    .toMatchObject({
      organizationId: AUTHENTICATED_ORGANIZATION_ID,
      status: DesktopAuthStatus.Authenticated,
      userId: AUTHENTICATED_USER_ID,
    });
  await gotoNav(page, DASHBOARD_NAV);
  await expect(
    page.getByRole("heading", {
      exact: true,
      level: 1,
      name: DASHBOARD_HEADING,
    })
  ).toBeVisible({ timeout: READ_TIMEOUT_MS });
}

function launchSyncOffCloudDashboard(
  dirs: SeededSessionsDirs,
  apiOrigin: string
) {
  return launchAuthenticatedDesktopApp({
    seedDashboardStorage: true,
    sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
    beforeLaunch: (launchUserDataDir) => {
      seedDesktopSettings(launchUserDataDir, {
        activeConfigId: CLOUD_PROFILE_ID,
        apiOrigin,
        cloudConnectionEnabled: true,
        dataSyncLevel: DataSyncLevel.Off,
        savedConfigs: [
          {
            apiOrigin,
            gatewayId: AUTHENTICATED_GATEWAY_ID,
            id: CLOUD_PROFILE_ID,
            name: "ISS-15114 Sync Off Cloud E2E",
            webAppOrigin: "http://127.0.0.1:3000",
          },
        ],
        syncConsentOrganizationId: AUTHENTICATED_ORGANIZATION_ID,
        syncObservabilityTier: SyncObservabilityTier.Local,
      });
    },
    cloudReadReadiness: drainedCloudReadReadiness(),
    env: seededSessionsEnv(dirs, { CL_AUTH_API_ORIGIN: apiOrigin }),
    userDataDir: dirs.userDataDir,
  });
}

/** The `panel` and `intent` of the Settings route the hash is on. */
function settingsRouteQuery(
  page: Page
): Promise<{ intent: string | null; panel: string | null }> {
  return page.evaluate(() => {
    const query = new URLSearchParams(window.location.hash.split("?")[1] ?? "");
    return { intent: query.get("intent"), panel: query.get("panel") };
  });
}

function readPersistedSettings(userDataDir: string): Record<string, unknown> {
  return JSON.parse(
    fs.readFileSync(path.join(userDataDir, "desktop-settings.json"), "utf8")
  );
}

function viewerSelfHistoryReads(
  reads: RecordedCloudRead[]
): RecordedCloudRead[] {
  return reads.filter(
    (read) =>
      read.pathname === "/agent-sessions" &&
      read.params.get("viewerScope") === AgentSessionViewerScope.Self
  );
}

function meWeekUtilizationReads(
  reads: RecordedCloudRead[]
): RecordedCloudRead[] {
  return reads.filter(
    (read) =>
      read.pathname === "/insights/utilization" &&
      read.params.get("scope") === InsightsScope.Me &&
      read.params.get("period") === InsightsPeriod.Week
  );
}

type SyncOffDashboardCloudServer = {
  close: () => Promise<void>;
  origin: string;
  reads: RecordedCloudRead[];
};

async function startSyncOffDashboardCloudServer(): Promise<SyncOffDashboardCloudServer> {
  const reads: RecordedCloudRead[] = [];
  const server = createServer((request, response) => {
    const requestUrl = new URL(request.url ?? "/", CLOUD_REQUEST_ORIGIN);
    reads.push({
      params: requestUrl.searchParams,
      pathname: requestUrl.pathname,
    });
    routeDashboardRequest(request, response, requestUrl);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("The sync-off dashboard cloud stand-in did not bind.");
  }
  return {
    origin: `http://127.0.0.1:${address.port}`,
    reads,
    close: () =>
      new Promise<void>((resolve, rejectClose) => {
        server.close((error) => {
          if (error) {
            rejectClose(error);
            return;
          }
          resolve();
        });
      }),
  };
}

function routeDashboardRequest(
  request: IncomingMessage,
  response: ServerResponse,
  requestUrl: URL
): void {
  if (
    routeDesktopSessionRefresh(request, response) ||
    routeConnectedDevicesRequest(request, response)
  ) {
    return;
  }
  if (request.method !== "GET") {
    writeCloudNotFound(response);
    return;
  }
  const pathname = requestUrl.pathname;
  if (pathname === "/agent-sessions") {
    writeCloudResult(
      response,
      agentSessions(requestUrl.searchParams.get("viewerScope"))
    );
    return;
  }
  if (pathname === "/insights/delivery") {
    writeCloudResult(response, deliveryInsights());
    return;
  }
  if (pathname === "/insights/utilization") {
    writeCloudResult(response, utilizationInsights());
    return;
  }
  if (pathname === "/insights/agents") {
    writeCloudResult(response, agentsInsights());
    return;
  }
  writeCloudNotFound(response);
}

/**
 * The viewer-scoped count is the reader's older synced history; the unscoped
 * read is the org's Recent Sessions, whose non-zero total keeps the page off
 * its never-synced empty.
 */
function agentSessions(viewerScope: string | null): AgentSessionListResponse {
  if (viewerScope === AgentSessionViewerScope.Self) {
    return { items: [], total: 3, viewerScope: AgentSessionViewerScope.Self };
  }
  return {
    items: [sessionListRow({ name: "ISS-15114 org session" })],
    total: 1,
    viewerScope: AgentSessionViewerScope.Organization,
  };
}

const EMPTY_TIME_SERIES: TimeSeries = { points: [], series: [] };

function deliveryInsights(): DeliveryInsightsResponse {
  return {
    charts: {
      branchesWithoutPr: [],
      branchLifespan: [],
      meanTimeToMerge: [],
      prByRepo: [],
      prByState: [],
      prTrend: EMPTY_TIME_SERIES,
    },
    kpis: [],
  };
}

/** A settled zero for the window's Sessions KPI. */
function utilizationInsights(): UtilizationInsightsResponse {
  return {
    charts: { eventActivity: EMPTY_TIME_SERIES, reviewQueue: [] },
    kpis: [
      {
        deltaPct: null,
        format: KpiFormat.Number,
        key: InsightsKpiKey.Sessions,
        label: "Sessions",
        sub: "",
        value: 0,
      },
    ],
  };
}

function agentsInsights(): AgentsInsightsResponse {
  return {
    charts: {
      modelBreakdown: [],
      modelUsageOverTime: EMPTY_TIME_SERIES,
    },
    kpis: [],
  };
}

function writeCloudResult(response: ServerResponse, data: unknown): void {
  response.setHeader("Content-Type", "application/json");
  response.end(JSON.stringify({ data, success: true }));
}

function writeCloudNotFound(response: ServerResponse): void {
  response.statusCode = 404;
  writeCloudResult(response, { error: "not found" });
}
