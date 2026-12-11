import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { expect, test } from "@playwright/test";
import {
  type AgentSessionListResponse,
  AgentSessionViewerScope,
} from "@repo/api/src/types/agent-session.ts";
import type {
  AgentsInsightsResponse,
  DeliveryInsightsResponse,
  TimeSeries,
  UtilizationInsightsResponse,
} from "@repo/api/src/types/insights.ts";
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
  launchDesktopApp,
  seedDesktopSettings,
} from "./helpers/desktop-app";
import { openSeedClient } from "./helpers/desktop-seed-core";
import { initializeDesktopProfileSchema } from "./helpers/initialize-desktop-profile-schema";
import {
  readLocalSessionSourceGateStats,
  releaseLocalSessionSource,
} from "./helpers/local-session-source-gate";
import {
  seedSessionsList,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";
import {
  cleanupSeededSessionsDirs,
  makeSeededSessionsDirs,
  seededSessionsEnv,
} from "./helpers/seeded-sessions-list";

const EMPTY_STATE_TEXT = "No agent sessions yet";
const ZERO_SESSIONS_TEXT = /0 sessions/;
const READ_TIMEOUT_MS = 30_000;

test.describe("Dashboard pre-readiness zero (ISS-6002)", () => {
  test("holds the loading treatment until the local source can serve rows", async () => {
    const dirs = makeSeededSessionsDirs("desktop-iss6002");
    let cleanup: (() => Promise<void>) | undefined;

    try {
      const launched = await launchDesktopApp({
        env: seededSessionsEnv(dirs),
        localSessionSourceGate: true,
        userDataDir: dirs.userDataDir,
      });
      cleanup = launched.cleanup;
      const { app, page, pageErrors } = launched;

      await gotoNav(page, "dashboard");
      await expect(
        page.getByRole("heading", {
          exact: true,
          level: 1,
          name: DASHBOARD_HEADING,
        })
      ).toBeVisible({ timeout: READ_TIMEOUT_MS });

      const dashboardSkeletons = page
        .getByTestId("desktop-content-viewport")
        .locator('[data-slot="skeleton"]');
      await expect(dashboardSkeletons.first()).toBeVisible({
        timeout: READ_TIMEOUT_MS,
      });

      await expect
        .poll(
          async () =>
            (await readLocalSessionSourceGateStats(app))
              .heldZeroSessionListReads,
          {
            message:
              "session-list read should complete with total 0 before releasing the held source",
            timeout: READ_TIMEOUT_MS,
          }
        )
        .toBeGreaterThan(0);

      await expect(dashboardSkeletons.first()).toBeVisible();
      await expect(page.getByText(EMPTY_STATE_TEXT)).toHaveCount(0);
      await expect(page.getByText(ZERO_SESSIONS_TEXT)).toHaveCount(0);

      const heldProbes = await releaseLocalSessionSource(app);
      expect(heldProbes).toBeGreaterThan(0);

      await expect(page.getByText(EMPTY_STATE_TEXT)).toBeVisible({
        timeout: READ_TIMEOUT_MS,
      });
      await expect(dashboardSkeletons).toHaveCount(0);
      expect(pageErrors).toEqual([]);
    } finally {
      try {
        await cleanup?.();
      } finally {
        cleanupSeededSessionsDirs(dirs);
      }
    }
  });
});

test.describe("Dashboard cloud empty state (ISS-6972)", () => {
  test("names the workspace, not this Mac, when the cloud is empty", async () => {
    test.setTimeout(240_000);

    const dirs = makeSeededSessionsDirs("desktop-iss6972");
    const server = await startEmptyWorkspaceCloudServer();

    try {
      await initializeDesktopProfileSchema(dirs.userDataDir);
      await waitForBranchesSchema(dirs.userDataDir);

      await seedSessionsList(dirs.userDataDir, LOCAL_SESSION_SEEDS);
      await expectLocalSessionsSeeded(dirs.userDataDir);

      const { page, pageErrors, cleanup } = await launchAuthenticatedDesktopApp(
        {
          seedDashboardStorage: true,
          sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
          beforeLaunch: (launchUserDataDir) => {
            seedDesktopSettings(launchUserDataDir, {
              activeConfigId: CLOUD_PROFILE_ID,
              apiOrigin: server.origin,
              cloudConnectionEnabled: true,
              dataSyncLevel: "full",
              savedConfigs: [
                {
                  apiOrigin: server.origin,
                  gatewayId: AUTHENTICATED_GATEWAY_ID,
                  id: CLOUD_PROFILE_ID,
                  name: "ISS-6972 Cloud E2E",
                  webAppOrigin: "http://127.0.0.1:3000",
                },
              ],
              syncConsentOrganizationId: AUTHENTICATED_ORGANIZATION_ID,
              syncObservabilityTier: "full",
            });
          },
          cloudReadReadiness: drainedCloudReadReadiness(),
          env: seededSessionsEnv(dirs, {
            CL_AUTH_API_ORIGIN: server.origin,
          }),
          userDataDir: dirs.userDataDir,
        }
      );

      try {
        await expect
          .poll(
            () => page.evaluate(() => window.desktopApi.getDesktopAuthState()),
            { timeout: READ_TIMEOUT_MS }
          )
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

        const resolvedEmptySurface = page.getByText(ACTIVITY_EMPTY_TITLE, {
          exact: true,
        });
        await expect(resolvedEmptySurface).toBeVisible({
          timeout: READ_TIMEOUT_MS,
        });
        await expect(resolvedEmptySurface).toHaveCount(1);

        await expect(page.getByText(WORKSPACE_EMPTY_TEXT)).toBeVisible({
          timeout: READ_TIMEOUT_MS,
        });
        await expect(page.getByText(EMPTY_STATE_TEXT)).toHaveCount(0);
        await expect(page.getByText(LOCAL_EMPTY_CLAIM)).toHaveCount(0);
        expect(pageErrors).toEqual([]);
      } finally {
        await cleanup();
      }
    } finally {
      await server.close();
      cleanupSeededSessionsDirs(dirs);
    }
  });
});

const ACTIVITY_EMPTY_TITLE = "No activity yet";
const WORKSPACE_EMPTY_TEXT = "No sessions in this workspace yet";
const LOCAL_EMPTY_CLAIM = /computed locally, nothing uploaded/;
const CLOUD_PROFILE_ID = "iss-6972-cloud-profile";
const CLOUD_REQUEST_ORIGIN = "http://127.0.0.1";

const LOCAL_SESSION_SEEDS = [
  { sessionId: "iss-6972-local-session-1", name: "ISS-6972 local seed 1" },
  { sessionId: "iss-6972-local-session-2", name: "ISS-6972 local seed 2" },
  { sessionId: "iss-6972-local-session-3", name: "ISS-6972 local seed 3" },
];

async function expectLocalSessionsSeeded(userDataDir: string): Promise<void> {
  const client = openSeedClient(userDataDir);
  try {
    const result = await client.execute(
      "SELECT COUNT(*) AS total FROM sessions"
    );
    expect(result.rows[0]?.total).toBe(LOCAL_SESSION_SEEDS.length);
  } finally {
    client.close();
  }
}

type EmptyWorkspaceCloudServer = {
  close: () => Promise<void>;
  origin: string;
};

async function startEmptyWorkspaceCloudServer(): Promise<EmptyWorkspaceCloudServer> {
  const server = createServer((request, response) => {
    routeEmptyWorkspaceRequest(request, response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("The empty-workspace cloud stand-in did not bind.");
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

function routeEmptyWorkspaceRequest(
  request: IncomingMessage,
  response: ServerResponse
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
    writeCloudResult(response, emptyWorkspaceSessions());
    return;
  }
  if (pathname === "/insights/delivery") {
    writeCloudResult(response, emptyDeliveryInsights());
    return;
  }
  if (pathname === "/insights/utilization") {
    writeCloudResult(response, emptyUtilizationInsights());
    return;
  }
  if (pathname === "/insights/agents") {
    writeCloudResult(response, emptyAgentsInsights());
    return;
  }
  writeCloudNotFound(response);
}

function emptyWorkspaceSessions(): AgentSessionListResponse {
  return {
    items: [],
    total: 0,
    viewerScope: AgentSessionViewerScope.Organization,
  };
}

const EMPTY_TIME_SERIES: TimeSeries = { points: [], series: [] };

function emptyDeliveryInsights(): DeliveryInsightsResponse {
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

function emptyUtilizationInsights(): UtilizationInsightsResponse {
  return {
    charts: { eventActivity: EMPTY_TIME_SERIES, reviewQueue: [] },
    kpis: [],
  };
}

function emptyAgentsInsights(): AgentsInsightsResponse {
  return {
    charts: { modelBreakdown: [], modelUsageOverTime: EMPTY_TIME_SERIES },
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
