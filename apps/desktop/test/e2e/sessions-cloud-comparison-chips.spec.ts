import fs from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import os from "node:os";
import path from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import {
  type AgentSessionUsageSummary,
  AgentSessionViewerScope,
} from "@repo/api/src/types/agent-session.ts";
import {
  AgentSessionComparisonMetric,
  AgentSessionComparisonMode,
} from "@repo/api/src/types/agent-session-usage-comparison.ts";
import { DesktopAuthStatus } from "../../src/shared/contracts.js";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import {
  AUTHENTICATED_ACCESS_TOKEN,
  AUTHENTICATED_GATEWAY_ID,
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  createAuthenticatedDesktopSessionRecord,
  routeDesktopSessionRefresh,
} from "./helpers/branch-details-authenticated-cloud";
import {
  clickDesktopDateRange,
  DesktopDateRangeLabel,
  drainedCloudReadReadiness,
  gotoNav,
  seedDesktopFeatureFlags,
  seedDesktopSettings,
} from "./helpers/desktop-app";
import { initializeDesktopProfileSchema } from "./helpers/initialize-desktop-profile-schema";
import { waitForBranchesSchema } from "./helpers/seed-branches-db";
import { sessionsListStubBodyFor } from "./helpers/sessions-list-cloud-stub";
import {
  CARD_SELECTOR,
  MOUNT_TIMEOUT_MS,
  STRIP_SELECTOR,
} from "./helpers/summary-strip";

const SESSIONS_CARD_LABEL = "Sessions";
const DELTA_CHIP_TEST_ID = "metric-delta-chip";
const LABEL_TEXT_SLOT = '[data-slot="metric-card-label-text"]';
const COMPARISON_DECLINED = "No comparison";
const MOM_CAPTION = "MoM";

const SESSIONS_DELTA_PCT = 25;
const SESSIONS_DELTA_TEXT = "+25%";

const PROFILE_ID = "iss-6041-cloud-comparison-profile";
const SESSION_COUNT = 50;
const REQUEST_ORIGIN = "http://127.0.0.1";

type RecordedRequest = {
  authorization: string | null;
  method: string;
  url: string;
};

type SessionsCloudServer = {
  close: () => Promise<void>;
  origin: string;
  requests: RecordedRequest[];
};

test.describe("Sessions cloud period comparison (ISS-6041)", () => {
  test("asks the cloud producer for the prior window and chips the delta", async () => {
    test.setTimeout(240_000);

    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "iss-6041-claude-")
    );
    const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), "iss-6041-codex-"));
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "iss-6041-udd-"));
    const server = await startSessionsCloudServer();

    try {
      await initializeDesktopProfileSchema(userDataDir);
      await waitForBranchesSchema(userDataDir);

      const { page, pageErrors, cleanup } = await launchAuthenticatedDesktopApp(
        {
          cloudReadReadiness: drainedCloudReadReadiness(),
          beforeLaunch: (launchUserDataDir) => {
            seedDesktopSettings(launchUserDataDir, {
              activeConfigId: PROFILE_ID,
              apiOrigin: server.origin,
              cloudConnectionEnabled: true,
              savedConfigs: [
                {
                  apiOrigin: server.origin,
                  gatewayId: AUTHENTICATED_GATEWAY_ID,
                  id: PROFILE_ID,
                  name: "ISS-6041 Cloud Comparison E2E",
                  webAppOrigin: "http://127.0.0.1:3000",
                },
              ],
            });
            seedDesktopFeatureFlags(launchUserDataDir, {});
          },
          env: {
            CLAUDE_HOME: claudeHome,
            CL_AUTH_API_ORIGIN: server.origin,
            CODEX_HOME: codexHome,
          },
          sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
          userDataDir,
        }
      );

      try {
        await expect
          .poll(() =>
            page.evaluate(() => window.desktopApi.getDesktopAuthState())
          )
          .toMatchObject({
            organizationId: AUTHENTICATED_ORGANIZATION_ID,
            status: DesktopAuthStatus.Authenticated,
            userId: AUTHENTICATED_USER_ID,
          });

        await gotoNav(page, "sessions");
        await clickDesktopDateRange(page, DesktopDateRangeLabel.Last30Days);

        const chip = sessionsCardDeltaChip(page);
        await expect(chip).toHaveText(SESSIONS_DELTA_TEXT, {
          timeout: MOUNT_TIMEOUT_MS,
        });
        await expect(sessionsCard(page)).toContainText(MOM_CAPTION);
        await expect(
          strip(page).getByText(COMPARISON_DECLINED).first()
        ).toBeVisible();

        const comparisonReads = usageRequests(server.requests).filter(
          (request) =>
            searchParams(request).get("comparison") ===
            AgentSessionComparisonMode.Prior
        );
        expect(
          comparisonReads.length,
          "the Cloud-mode Sessions read never asked for the prior window"
        ).toBeGreaterThanOrEqual(1);
        expect(
          comparisonReads.flatMap((request) =>
            [...searchParams(request).keys()].filter((key) =>
              USAGE_STRIPPED_KEYS.has(key)
            )
          )
        ).toEqual([]);
        expect(
          comparisonReads
            .filter(
              (request) =>
                request.authorization !== `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
            )
            .map((request) => request.url)
        ).toEqual([]);
        expect(
          listRequests(server.requests).filter((request) =>
            searchParams(request).has("comparison")
          )
        ).toEqual([]);
        expect(pageErrors).toEqual([]);
      } finally {
        await cleanup();
      }
    } finally {
      await server.close();
      fs.rmSync(claudeHome, { force: true, recursive: true });
      fs.rmSync(codexHome, { force: true, recursive: true });
      fs.rmSync(userDataDir, { force: true, recursive: true });
    }
  });
});

const USAGE_STRIPPED_KEYS = new Set(["limit", "offset", "sortBy", "sortDir"]);

function strip(page: Page): Locator {
  return page.locator(STRIP_SELECTOR).locator("visible=true").first();
}

function sessionsCard(page: Page): Locator {
  return strip(page)
    .locator(CARD_SELECTOR)
    .filter({
      has: page.locator(LABEL_TEXT_SLOT, {
        hasText: new RegExp(`^${SESSIONS_CARD_LABEL}$`),
      }),
    });
}

function sessionsCardDeltaChip(page: Page): Locator {
  return sessionsCard(page).getByTestId(DELTA_CHIP_TEST_ID);
}

function searchParams(request: RecordedRequest): URLSearchParams {
  return new URL(request.url, REQUEST_ORIGIN).searchParams;
}

function usageRequests(requests: RecordedRequest[]): RecordedRequest[] {
  return requests.filter(
    (request) =>
      new URL(request.url, REQUEST_ORIGIN).pathname === "/agent-sessions/usage"
  );
}

function listRequests(requests: RecordedRequest[]): RecordedRequest[] {
  return requests.filter(
    (request) =>
      new URL(request.url, REQUEST_ORIGIN).pathname === "/agent-sessions"
  );
}

async function startSessionsCloudServer(): Promise<SessionsCloudServer> {
  const requests: RecordedRequest[] = [];
  const server = createServer((request, response) => {
    requests.push({
      authorization: request.headers.authorization ?? null,
      method: request.method ?? "GET",
      url: request.url ?? "/",
    });
    routeSessionsRequest(request, response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("The Sessions cloud stand-in did not bind.");
  }
  return {
    origin: `http://127.0.0.1:${address.port}`,
    requests,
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

function routeSessionsRequest(
  request: IncomingMessage,
  response: ServerResponse
): void {
  if (routeDesktopSessionRefresh(request, response)) {
    return;
  }
  const requestUrl = new URL(request.url ?? "/", REQUEST_ORIGIN);
  if (request.method !== "GET") {
    writeNotFound(response);
    return;
  }
  if (requestUrl.pathname === "/agent-sessions/usage") {
    writeApiResult(
      response,
      usageFixture(
        requestUrl.searchParams.get("comparison") ===
          AgentSessionComparisonMode.Prior
      )
    );
    return;
  }
  if (requestUrl.pathname === "/agent-sessions") {
    writeApiResult(
      response,
      sessionsListStubBodyFor(requestUrl.searchParams, [])
    );
    return;
  }
  if (requestUrl.pathname === "/compute-targets/has-connected-agent") {
    writeApiResult(response, { hasConnectedAgent: true });
    return;
  }
  writeNotFound(response);
}

function usageFixture(compared: boolean): AgentSessionUsageSummary {
  return {
    apiEstimatedCost: 412,
    byHarness: [],
    byModel: [],
    byRepository: [
      {
        errorCount: 0,
        estimatedCost: 412,
        inputTokens: 480_000,
        outputTokens: 120_000,
        repositoryFullName: "acme/web",
        sessionCount: SESSION_COUNT,
      },
    ],
    byUser: [],
    ...(compared
      ? {
          comparison: {
            deltas: {
              [AgentSessionComparisonMetric.Sessions]: SESSIONS_DELTA_PCT,
            },
            priorEndDate: "2026-07-13T23:59:59.999Z",
            priorStartDate: "2026-06-14T00:00:00.000Z",
          },
        }
      : {}),
    earliestSessionAt: null,
    lastSyncTargets: [],
    latestSessionAt: null,
    subscriptionEstimatedCost: 0,
    totalCacheReadTokens: 0,
    totalCacheWriteTokens: 0,
    totalEstimatedCost: 412,
    totalInputTokens: 480_000,
    totalOutputTokens: 120_000,
    totalSessions: SESSION_COUNT,
    viewerScope: AgentSessionViewerScope.Organization,
  };
}

function writeApiResult(response: ServerResponse, data: unknown): void {
  response.setHeader("Content-Type", "application/json");
  response.end(JSON.stringify({ data, success: true }));
}

function writeNotFound(response: ServerResponse): void {
  response.statusCode = 404;
  writeApiResult(response, { error: "not found" });
}
