import fs from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  type AgentSessionListItem,
  type AgentSessionListResponse,
  type AgentSessionUsageSummary,
  AgentSessionViewerScope,
} from "@repo/api/src/types/agent-session.ts";
import { SESSION_STATUS } from "@repo/api/src/types/session-status.ts";
import { sessionsListResponseBody } from "../../../../e2e/helpers/sessions-keyset-fixtures.ts";
import { DesktopAuthStatus } from "../../src/shared/contracts.js";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import {
  AUTHENTICATED_ACCESS_TOKEN,
  AUTHENTICATED_GATEWAY_ID,
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  type AuthenticatedCloudRequest,
  closeServer,
  createAuthenticatedDesktopSessionRecord,
  rejectNotFound,
  routeDesktopSessionRefresh,
  writeApiResult,
} from "./helpers/branch-details-authenticated-cloud";
import { pushCloudSyncProgress } from "./helpers/cloud-sync-progress-control";
import {
  type E2eCloudSyncProgress,
  identifiedCloudSyncProgress,
} from "./helpers/cloud-sync-progress-fixture";
import {
  drainedCloudReadReadiness,
  gotoNav,
  seedDesktopSettings,
} from "./helpers/desktop-app";
import { initializeDesktopProfileSchema } from "./helpers/initialize-desktop-profile-schema";
import { waitForBranchesSchema } from "./helpers/seed-branches-db";

const PROFILE_ID = "iss-9184-cloud-upsync-refresh-profile";
const REQUEST_ORIGIN = "http://127.0.0.1";
const SESSIONS_LIST_PATH = "/agent-sessions";
const SESSIONS_USAGE_PATH = "/agent-sessions/usage";
const CONNECTED_AGENT_PATH = "/compute-targets/has-connected-agent";
const EXPECTED_AUTHORIZATION = `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`;

const SESSION_NAME = "ISS-9184 upsync session";
const SESSION_COUNT = 1;

const OWED_BACKFILL_SESSIONS = 5;
const DELIVERED_BEFORE = 10;
const DELIVERED_AFTER = 12;
const IN_FLIGHT_TOTAL_SESSIONS = 20;

const LIST_MOUNT_TIMEOUT_MS = 30_000;
const REFRESH_BUDGET_MS = 30_000;
const LIST_READ_QUIET_MS = 3000;
const LIST_READ_QUIESCENCE_TIMEOUT_MS = 60_000;

type SessionsCloudServer = {
  close: () => Promise<void>;
  origin: string;
  requests: AuthenticatedCloudRequest[];
};

test.describe("Cloud Sessions upsync refresh (ISS-9184)", () => {
  test("refetches the cloud list when sessions land under an unchanged queue depth", async () => {
    test.setTimeout(240_000);

    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "iss-9184-claude-")
    );
    const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), "iss-9184-codex-"));
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "iss-9184-udd-"));
    const server = await startSessionsCloudServer();

    try {
      await initializeDesktopProfileSchema(userDataDir);
      await waitForBranchesSchema(userDataDir);

      const { app, page, pageErrors, cleanup } =
        await launchAuthenticatedDesktopApp({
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
                  name: "ISS-9184 Cloud Upsync Refresh E2E",
                  webAppOrigin: "http://127.0.0.1:3000",
                },
              ],
            });
          },
          cloudReadReadiness: drainedCloudReadReadiness(),
          cloudSyncProgress: backfillingSample(DELIVERED_BEFORE),
          env: {
            CLAUDE_HOME: claudeHome,
            CL_AUTH_API_ORIGIN: server.origin,
            CODEX_HOME: codexHome,
          },
          sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
          userDataDir,
        });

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
        await expect(
          page.getByRole("link", { name: SESSION_NAME })
        ).toBeVisible({ timeout: LIST_MOUNT_TIMEOUT_MS });

        const readsBeforeDelivery = await waitForListReadQuiescence(server);
        expect(
          readsBeforeDelivery,
          "the Sessions view never issued an authenticated cloud list read"
        ).toBeGreaterThanOrEqual(1);

        await pushCloudSyncProgress(app, backfillingSample(DELIVERED_AFTER));

        await expect
          .poll(() => authenticatedListReads(server.requests).length, {
            timeout: REFRESH_BUDGET_MS,
          })
          .toBeGreaterThan(readsBeforeDelivery);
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

function backfillingSample(delivered: number): E2eCloudSyncProgress {
  return {
    ...identifiedCloudSyncProgress(),
    backfilling: true,
    caughtUp: false,
    deliveredSessions: delivered,
    inFlightTotalSessions: IN_FLIGHT_TOTAL_SESSIONS,
    pendingBackfillSessions: OWED_BACKFILL_SESSIONS,
    pendingIncrementalSessions: 0,
  };
}

function authenticatedListReads(
  requests: AuthenticatedCloudRequest[]
): AuthenticatedCloudRequest[] {
  return requests.filter(
    (request) =>
      request.method === "GET" &&
      request.pathname === SESSIONS_LIST_PATH &&
      request.authorization === EXPECTED_AUTHORIZATION
  );
}

async function waitForListReadQuiescence(
  server: SessionsCloudServer
): Promise<number> {
  let previous = -1;
  await expect
    .poll(
      () => {
        const current = authenticatedListReads(server.requests).length;
        const quiet = current === previous;
        previous = current;
        return quiet;
      },
      {
        intervals: [LIST_READ_QUIET_MS],
        timeout: LIST_READ_QUIESCENCE_TIMEOUT_MS,
      }
    )
    .toBe(true);
  return previous;
}

async function startSessionsCloudServer(): Promise<SessionsCloudServer> {
  const requests: AuthenticatedCloudRequest[] = [];
  const server = createServer((request, response) => {
    const requestUrl = URL.parse(`${REQUEST_ORIGIN}${request.url ?? "/"}`);
    if (!requestUrl) {
      rejectNotFound(response);
      return;
    }
    requests.push({
      authorization: request.headers.authorization ?? null,
      method: request.method ?? "GET",
      pathname: requestUrl.pathname,
      search: requestUrl.search,
    });
    routeSessionsRequest(request, requestUrl.pathname, response);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    await closeServer(server);
    throw new Error("The ISS-9184 Sessions cloud stand-in did not bind.");
  }
  return {
    origin: `http://127.0.0.1:${address.port}`,
    requests,
    close: () => closeServer(server),
  };
}

function routeSessionsRequest(
  request: IncomingMessage,
  pathname: string,
  response: ServerResponse
): void {
  if (routeDesktopSessionRefresh(request, response)) {
    return;
  }
  if (request.method !== "GET") {
    rejectNotFound(response);
    return;
  }
  if (pathname === SESSIONS_LIST_PATH) {
    writeApiResult(
      response,
      sessionsListResponseBody(
        `${REQUEST_ORIGIN}${request.url ?? "/"}`,
        listFixture()
      )
    );
    return;
  }
  if (pathname === SESSIONS_USAGE_PATH) {
    writeApiResult(response, usageFixture());
    return;
  }
  if (pathname === CONNECTED_AGENT_PATH) {
    writeApiResult(response, { hasConnectedAgent: true });
    return;
  }
  rejectNotFound(response);
}

function listFixture(): AgentSessionListResponse {
  return {
    items: [sessionRow()],
    total: SESSION_COUNT,
    viewerScope: AgentSessionViewerScope.Organization,
  };
}

function sessionRow(): AgentSessionListItem {
  const startedAt = new Date("2026-08-20T12:00:00.000Z");
  const endedAt = new Date("2026-08-20T12:30:00.000Z");
  return {
    agentCount: 1,
    awaitingInputSince: null,
    baseBranch: "main",
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    computeTarget: {
      id: "compute-target-iss-9184",
      isOnline: true,
      lastSeenAt: endedAt,
      machineName: "MacBook Pro",
    },
    cwd: "/workspace/closedloop-ai",
    endedAt,
    errorCount: 0,
    estimatedCost: 0,
    externalSessionId: "external-iss-9184-1",
    harness: "claude",
    id: "iss-9184-session-1",
    inputTokens: 0,
    lastActivityAt: endedAt,
    model: "claude-opus-5",
    name: SESSION_NAME,
    outputTokens: 0,
    project: null,
    repositoryFullName: "closedloop-ai/closedloop-ai",
    slug: "SES-9184",
    sourceArtifactId: null,
    sourceLoopId: null,
    startedAt,
    status: SESSION_STATUS.INACTIVE,
    toolUseCount: 0,
    updatedAt: endedAt,
    user: {
      avatarUrl: null,
      email: "<redacted-email>",
      firstName: "Upsync",
      id: AUTHENTICATED_USER_ID,
      lastName: "Fixture",
    },
    worktreePath: null,
  };
}

function usageFixture(): AgentSessionUsageSummary {
  return {
    apiEstimatedCost: 0,
    byHarness: [],
    byModel: [],
    byRepository: [
      {
        errorCount: 0,
        estimatedCost: 0,
        inputTokens: 0,
        outputTokens: 0,
        repositoryFullName: "closedloop-ai/closedloop-ai",
        sessionCount: SESSION_COUNT,
      },
    ],
    byUser: [],
    earliestSessionAt: null,
    lastSyncTargets: [],
    latestSessionAt: null,
    subscriptionEstimatedCost: 0,
    totalCacheReadTokens: 0,
    totalCacheWriteTokens: 0,
    totalEstimatedCost: 0,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalSessions: SESSION_COUNT,
    viewerScope: AgentSessionViewerScope.Organization,
  };
}
