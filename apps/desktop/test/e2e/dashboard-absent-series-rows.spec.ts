import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { expect, type Page, test } from "@playwright/test";
import {
  type AgentSessionListResponse,
  AgentSessionViewerScope,
} from "@repo/api/src/types/agent-session.ts";
import type {
  ActivityHeatmap,
  AgentsInsightsResponse,
  DeliveryInsightsResponse,
  TimeSeries,
  UtilizationInsightsResponse,
} from "@repo/api/src/types/insights.ts";
import { DashboardTourAnchor } from "@repo/app/insights/components/overview/dashboard-tour-anchors.ts";
import {
  DESKTOP_RECENT_SESSIONS_TITLE,
  DESKTOP_SYNCED_SESSIONS_DESCRIPTION,
  DESKTOP_SYNCED_SESSIONS_TITLE,
  WEB_RECENT_SESSIONS_TITLE,
} from "@repo/app/insights/components/overview/recent-sessions-copy.ts";
import { sessionListRow } from "../../../../e2e/helpers/sessions-list-fixtures";
import { DesktopAuthStatus } from "../../src/shared/contracts.js";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import {
  AUTHENTICATED_GATEWAY_ID,
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  createAuthenticatedDesktopSessionRecord,
  routeDesktopSessionRefresh,
} from "./helpers/branch-details-authenticated-cloud";
import { DASHBOARD_HEADING } from "./helpers/dashboard-header-copy";
import {
  drainedCloudReadReadiness,
  gotoNav,
  seedDesktopSettings,
} from "./helpers/desktop-app";
import { initializeDesktopProfileSchema } from "./helpers/initialize-desktop-profile-schema";
import { waitForBranchesSchema } from "./helpers/seed-branches-db";
import {
  cleanupSeededSessionsDirs,
  makeSeededSessionsDirs,
  seededSessionsEnv,
} from "./helpers/seeded-sessions-list";

const READ_TIMEOUT_MS = 30_000;
const CLOUD_PROFILE_ID = "iss-9993-cloud-profile";
const CLOUD_REQUEST_ORIGIN = "http://127.0.0.1";

const STATS_ROW = `[data-tour="${DashboardTourAnchor.Stats}"]`;
const ACTIVITY_ROW = `[data-tour="${DashboardTourAnchor.Activity}"]`;
const AUTONOMY_ROW = `[data-tour="${DashboardTourAnchor.Autonomy}"]`;
const MODELS_ROW = `[data-tour="${DashboardTourAnchor.Models}"]`;
const SESSIONS_CARD = `[data-tour="${DashboardTourAnchor.Sessions}"]`;
const SESSIONS_UNDER_STATS = `${STATS_ROW} ~ * ${SESSIONS_CARD}`;
const SESSIONS_UNDER_ACTIVITY = `${ACTIVITY_ROW} ~ * ${SESSIONS_CARD}`;

const HEATMAP_EMPTY_COPY = "No activity in range yet";
const MODELS = ["claude-opus-4-5", "gpt-5.4"] as const;
const DATES = ["2026-05-14", "2026-05-15", "2026-05-16"] as const;

test.describe("Dashboard absent-series rows (ISS-9993)", () => {
  test("drops the activity and autonomy rows the cloud did not send, and re-anchors Recent Sessions", async () => {
    test.setTimeout(300_000);

    const dirs = makeSeededSessionsDirs("desktop-iss9993");
    const absent = await startDashboardCloudServer({ heatmap: false });
    const present = await startDashboardCloudServer({ heatmap: true });

    try {
      await initializeDesktopProfileSchema(dirs.userDataDir);
      await waitForBranchesSchema(dirs.userDataDir);

      const dropped = await launchCloudDashboard(dirs, absent.origin, true);
      try {
        await openCloudDashboard(dropped.page);

        await expect(dropped.page.locator(ACTIVITY_ROW)).toHaveCount(0);
        await expect(dropped.page.locator(AUTONOMY_ROW)).toHaveCount(0);
        await expect(dropped.page.getByText(HEATMAP_EMPTY_COPY)).toHaveCount(0);
        await expect(dropped.page.locator(SESSIONS_CARD)).toHaveCount(1);
        await expect(dropped.page.locator(SESSIONS_UNDER_STATS)).toHaveCount(1);

        expect(dropped.pageErrors).toEqual([]);
      } finally {
        await dropped.cleanup();
      }

      const kept = await launchCloudDashboard(dirs, present.origin);
      try {
        await openCloudDashboard(kept.page);

        await expect(kept.page.locator(ACTIVITY_ROW)).toHaveCount(1);
        await expect(kept.page.locator(SESSIONS_UNDER_ACTIVITY)).toHaveCount(1);
        await expect(kept.page.locator(SESSIONS_UNDER_STATS)).toHaveCount(0);
        await expect(kept.page.locator(AUTONOMY_ROW)).toHaveCount(0);

        await kept.page.screenshot({
          fullPage: true,
          path: test.info().outputPath("dashboard-absent-series-rows.png"),
        });
        expect(kept.pageErrors).toEqual([]);
      } finally {
        await kept.cleanup();
      }
    } finally {
      await absent.close();
      await present.close();
      cleanupSeededSessionsDirs(dirs);
    }
  });
});

function launchCloudDashboard(
  dirs: ReturnType<typeof makeSeededSessionsDirs>,
  apiOrigin: string,
  seedDashboardStorage = false
) {
  return launchAuthenticatedDesktopApp({
    seedDashboardStorage,
    sameProcessSessionSeed: seedDashboardStorage
      ? createAuthenticatedDesktopSessionRecord()
      : undefined,
    beforeLaunch: (launchUserDataDir) => {
      seedDesktopSettings(launchUserDataDir, {
        activeConfigId: CLOUD_PROFILE_ID,
        apiOrigin,
        cloudConnectionEnabled: true,
        dataSyncLevel: "full",
        savedConfigs: [
          {
            apiOrigin,
            gatewayId: AUTHENTICATED_GATEWAY_ID,
            id: CLOUD_PROFILE_ID,
            name: "ISS-9993 Cloud E2E",
            webAppOrigin: "http://127.0.0.1:3000",
          },
        ],
        syncConsentOrganizationId: AUTHENTICATED_ORGANIZATION_ID,
        syncObservabilityTier: "full",
      });
    },
    cloudReadReadiness: drainedCloudReadReadiness(),
    env: seededSessionsEnv(dirs, { CL_AUTH_API_ORIGIN: apiOrigin }),
    userDataDir: dirs.userDataDir,
  });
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

  await gotoNav(page, "dashboard");
  await expect(
    page.getByRole("heading", {
      exact: true,
      level: 1,
      name: DASHBOARD_HEADING,
    })
  ).toBeVisible({ timeout: READ_TIMEOUT_MS });
  await expect(
    page.getByText(DESKTOP_SYNCED_SESSIONS_TITLE, { exact: true })
  ).toBeVisible({ timeout: READ_TIMEOUT_MS });
  await expect(page.locator(`${MODELS_ROW} .recharts-area`)).toHaveCount(
    MODELS.length,
    { timeout: 45_000 }
  );
  const sessions = page.locator(SESSIONS_CARD);
  await expect(
    sessions.getByText(DESKTOP_SYNCED_SESSIONS_TITLE, { exact: true })
  ).toBeVisible();
  await expect(
    sessions.getByText(DESKTOP_SYNCED_SESSIONS_DESCRIPTION, { exact: true })
  ).toBeVisible();
  await expect(
    sessions.getByText(DESKTOP_RECENT_SESSIONS_TITLE, { exact: true })
  ).toHaveCount(0);
  await expect(
    sessions.getByText(WEB_RECENT_SESSIONS_TITLE, { exact: true })
  ).toHaveCount(0);
}

type DashboardCloudServer = {
  close: () => Promise<void>;
  origin: string;
};

async function startDashboardCloudServer({
  heatmap,
}: {
  heatmap: boolean;
}): Promise<DashboardCloudServer> {
  const server = createServer((request, response) => {
    routeDashboardRequest(request, response, heatmap);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("The dashboard cloud stand-in did not bind.");
  }
  return {
    origin: `http://127.0.0.1:${address.port}`,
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
  heatmap: boolean
): void {
  if (routeDesktopSessionRefresh(request, response)) {
    return;
  }
  const pathname = new URL(request.url ?? "/", CLOUD_REQUEST_ORIGIN).pathname;
  if (request.method !== "GET") {
    writeCloudNotFound(response);
    return;
  }
  if (pathname === "/agent-sessions") {
    writeCloudResult(response, workspaceSessions());
    return;
  }
  if (pathname === "/insights/delivery") {
    writeCloudResult(response, deliveryInsights());
    return;
  }
  if (pathname === "/insights/utilization") {
    writeCloudResult(response, utilizationInsights(heatmap));
    return;
  }
  if (pathname === "/insights/agents") {
    writeCloudResult(response, agentsInsights());
    return;
  }
  writeCloudNotFound(response);
}

function workspaceSessions(): AgentSessionListResponse {
  return {
    items: [sessionListRow({ name: "ISS-9993 cloud seed" })],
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

function utilizationInsights(heatmap: boolean): UtilizationInsightsResponse {
  return {
    charts: {
      eventActivity: EMPTY_TIME_SERIES,
      reviewQueue: [],
      ...(heatmap ? { activityHeatmap: activityHeatmap() } : {}),
    },
    kpis: [],
  };
}

function activityHeatmap(): ActivityHeatmap {
  return {
    days: [...DATES],
    cells: [{ day: DATES[0], hour: 9, human: 3, agent: 1 }],
  };
}

function agentsInsights(): AgentsInsightsResponse {
  return {
    charts: {
      modelBreakdown: [],
      modelUsageOverTime: {
        series: MODELS.map((model) => ({ key: model, label: model })),
        points: DATES.map((date, dayIndex) => ({
          date,
          values: Object.fromEntries(
            MODELS.map((model, index) => [
              model,
              Number(((MODELS.length - index) * (dayIndex + 2)).toFixed(2)),
            ])
          ),
        })),
      },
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
