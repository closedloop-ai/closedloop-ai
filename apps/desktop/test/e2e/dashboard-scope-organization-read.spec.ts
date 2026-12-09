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
import {
  type AgentsInsightsResponse,
  type DeliveryInsightsResponse,
  InsightsScope,
  type TimeSeries,
  type UtilizationInsightsResponse,
} from "@repo/api/src/types/insights.ts";
import {
  DASHBOARD_SCOPE_LABEL,
  SCOPE_TOGGLE_OPTIONS,
} from "@repo/app/insights/components/overview/dashboard-scope-copy.ts";
import { DashboardTourAnchor } from "@repo/app/insights/components/overview/dashboard-tour-anchors.ts";
import { DESKTOP_SYNCED_SESSIONS_TITLE } from "@repo/app/insights/components/overview/recent-sessions-copy.ts";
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
const CHART_TIMEOUT_MS = 45_000;
const CLOUD_PROFILE_ID = "iss-10929-scope-cloud-profile";
const CLOUD_REQUEST_ORIGIN = "http://127.0.0.1";

const MODELS_ROW = `[data-tour="${DashboardTourAnchor.Models}"]`;
const MODELS_AREA = `${MODELS_ROW} .recharts-area`;

const MODELS_BY_SCOPE: Record<string, readonly string[]> = {
  [InsightsScope.Me]: ["claude-opus-4-5"],
  [InsightsScope.Org]: ["claude-opus-4-5", "gpt-5.4"],
};
const DATES = ["2026-05-14", "2026-05-15", "2026-05-16"] as const;

const ORG_OPTION = scopeOption(InsightsScope.Org);
const ME_OPTION = scopeOption(InsightsScope.Me);

type RecordedInsightsRead = { pathname: string; scope: string | null };

const TOGGLE_DRIVEN_INSIGHTS_PATHS = [
  "/insights/delivery",
  "/insights/agents",
] as const;

test.describe("Dashboard Me/Organization scope read (ISS-10929)", () => {
  test("selecting Organization moves the insights read to org scope", async () => {
    test.setTimeout(300_000);

    const dirs = makeSeededSessionsDirs("desktop-iss10929-scope");
    const cloud = await startScopedDashboardCloudServer();

    try {
      await initializeDesktopProfileSchema(dirs.userDataDir);
      await waitForBranchesSchema(dirs.userDataDir);

      const { page, pageErrors, cleanup } = await launchCloudDashboard(
        dirs,
        cloud.origin,
        true
      );
      try {
        await openCloudDashboard(page);

        await expect(page.locator(MODELS_AREA)).toHaveCount(
          MODELS_BY_SCOPE[InsightsScope.Me].length,
          { timeout: CHART_TIMEOUT_MS }
        );

        const scopeGroup = page.getByRole("radiogroup", {
          name: DASHBOARD_SCOPE_LABEL,
        });
        await expect(scopeGroup).toBeVisible();
        const meSegment = scopeGroup.getByRole("radio", {
          exact: true,
          name: ME_OPTION.label,
        });
        const orgSegment = scopeGroup.getByRole("radio", {
          exact: true,
          name: ORG_OPTION.label,
        });
        await expect(meSegment).toBeVisible();
        await expect(orgSegment).toBeVisible();

        const beforeClick = insightsScopes(cloud.reads);
        expect(beforeClick).toContain(InsightsScope.Me);
        expect(beforeClick).not.toContain(InsightsScope.Org);

        await orgSegment.click();

        await expect
          .poll(() => insightsScopes(cloud.reads), {
            timeout: READ_TIMEOUT_MS,
          })
          .toContain(InsightsScope.Org);

        await expect(page.locator(MODELS_AREA)).toHaveCount(
          MODELS_BY_SCOPE[InsightsScope.Org].length,
          { timeout: CHART_TIMEOUT_MS }
        );

        await page.screenshot({
          fullPage: true,
          path: test.info().outputPath("dashboard-scope-organization-read.png"),
        });
        expect(pageErrors).toEqual([]);
      } finally {
        await cleanup();
      }
    } finally {
      await cloud.close();
      cleanupSeededSessionsDirs(dirs);
    }
  });
});

function scopeOption(scope: InsightsScope): { label: string; value: string } {
  const option = SCOPE_TOGGLE_OPTIONS.find(
    (candidate) => candidate.value === scope
  );
  if (!option) {
    throw new Error(`SCOPE_TOGGLE_OPTIONS has no segment for "${scope}".`);
  }
  return option;
}

function insightsScopes(reads: RecordedInsightsRead[]): string[] {
  return reads
    .filter((read) =>
      TOGGLE_DRIVEN_INSIGHTS_PATHS.some((path) => path === read.pathname)
    )
    .map((read) => read.scope ?? "");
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
}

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
            name: "ISS-10929 Scope Cloud E2E",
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

type ScopedDashboardCloudServer = {
  close: () => Promise<void>;
  origin: string;
  reads: RecordedInsightsRead[];
};

async function startScopedDashboardCloudServer(): Promise<ScopedDashboardCloudServer> {
  const reads: RecordedInsightsRead[] = [];
  const server = createServer((request, response) => {
    const requestUrl = new URL(request.url ?? "/", CLOUD_REQUEST_ORIGIN);
    if (requestUrl.pathname.startsWith("/insights/")) {
      reads.push({
        pathname: requestUrl.pathname,
        scope: requestUrl.searchParams.get("scope"),
      });
    }
    routeDashboardRequest(request, response, requestUrl);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("The scoped dashboard cloud stand-in did not bind.");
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
  if (routeDesktopSessionRefresh(request, response)) {
    return;
  }
  if (request.method !== "GET") {
    writeCloudNotFound(response);
    return;
  }
  const pathname = requestUrl.pathname;
  if (pathname === "/agent-sessions") {
    writeCloudResult(response, workspaceSessions());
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
    writeCloudResult(
      response,
      agentsInsights(requestUrl.searchParams.get("scope"))
    );
    return;
  }
  writeCloudNotFound(response);
}

function workspaceSessions(): AgentSessionListResponse {
  return {
    items: [sessionListRow({ name: "ISS-10929 scope seed" })],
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

function utilizationInsights(): UtilizationInsightsResponse {
  return {
    charts: { eventActivity: EMPTY_TIME_SERIES, reviewQueue: [] },
    kpis: [],
  };
}

function agentsInsights(scope: string | null): AgentsInsightsResponse {
  const models =
    MODELS_BY_SCOPE[scope ?? ""] ?? MODELS_BY_SCOPE[InsightsScope.Me];
  return {
    charts: {
      modelBreakdown: [],
      modelUsageOverTime: {
        series: models.map((model) => ({ key: model, label: model })),
        points: DATES.map((date, dayIndex) => ({
          date,
          values: Object.fromEntries(
            models.map((model, index) => [
              model,
              Number(((models.length - index) * (dayIndex + 2)).toFixed(2)),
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
