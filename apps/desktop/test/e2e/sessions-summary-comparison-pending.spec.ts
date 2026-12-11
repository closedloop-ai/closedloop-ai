import fs from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { Socket } from "node:net";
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
  AUTHENTICATED_GATEWAY_ID,
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  createAuthenticatedDesktopSessionRecord,
  routeDesktopSessionRefresh,
} from "./helpers/branch-details-authenticated-cloud";
import {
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
const NO_PRIOR_PERIOD = "No prior period";
const COMPARISON_PENDING_LABEL = "Comparison loading";
const COMPARISON_DECLINED = "No comparison";

const SESSIONS_DELTA_PCT = 25;
const SESSIONS_DELTA_TEXT = "+25%";

const SESSION_COUNT = 50;
const THIRTY_DAY_RANGE_LABEL = "Last 30 days";
const REQUEST_ORIGIN = "http://127.0.0.1";
const ARM_TIMEOUT_MS = 240_000;

type SessionsCloudServer = {
  close: () => Promise<void>;
  holdUsage: () => void;
  heldUsageCount: () => number;
  origin: string;
  releaseUsage: () => void;
  sawComparisonOptIn: () => boolean;
  setComparisonGraded: (graded: boolean) => void;
};

test.describe("Sessions summary comparison pending state (ISS-7422)", () => {
  test("flag on, a scope change says the comparison is loading", async () => {
    test.setTimeout(ARM_TIMEOUT_MS);

    await withHeldScopeChange(
      { slug: "iss-7422-on" },
      async ({ page, server }) => {
        const card = sessionsCard(page);

        await expect(card.getByRole("status")).toContainText(
          COMPARISON_PENDING_LABEL,
          { timeout: MOUNT_TIMEOUT_MS }
        );
        await expect(card).not.toContainText(NO_PRIOR_PERIOD);
        await expect(sessionsCardDeltaChip(page)).toHaveCount(0);

        server.releaseUsage();
        await expect(sessionsCardDeltaChip(page)).toHaveText(
          SESSIONS_DELTA_TEXT,
          { timeout: MOUNT_TIMEOUT_MS }
        );
        await expect(card.getByRole("status")).toHaveCount(0);
      }
    );
  });
});

test.describe("Sessions summary comparison declined state (ISS-7525)", () => {
  test("flag on, a measured but ungraded comparison says the comparison was declined", async () => {
    test.setTimeout(ARM_TIMEOUT_MS);

    await withLaunchedSessionsApp(
      { graded: false, slug: "iss-7525-on" },
      async ({ page, server }) => {
        const card = sessionsCard(page);

        await expect(card).toContainText(COMPARISON_DECLINED, {
          timeout: MOUNT_TIMEOUT_MS,
        });
        await expect(card).not.toContainText(NO_PRIOR_PERIOD);
        await expect(sessionsCardDeltaChip(page)).toHaveCount(0);
        expect(
          server.sawComparisonOptIn(),
          "the Cloud-mode Sessions read never asked for the prior window, so the declined slot above proves nothing about the response"
        ).toBe(true);

        server.setComparisonGraded(true);
        await page
          .locator(`[aria-label="${THIRTY_DAY_RANGE_LABEL}"]:visible`)
          .click();
        await expect(sessionsCardDeltaChip(page)).toHaveText(
          SESSIONS_DELTA_TEXT,
          { timeout: MOUNT_TIMEOUT_MS }
        );
      }
    );
  });
});

async function withHeldScopeChange(
  { slug }: { slug: string },
  assert: (context: {
    page: Page;
    server: SessionsCloudServer;
  }) => Promise<void>
): Promise<void> {
  await withLaunchedSessionsApp({ slug }, async ({ page, server }) => {
    await expect(sessionsCardDeltaChip(page)).toHaveText(SESSIONS_DELTA_TEXT, {
      timeout: MOUNT_TIMEOUT_MS,
    });
    expect(
      server.sawComparisonOptIn(),
      "the Cloud-mode Sessions read never asked for the prior window, so the chip above proves nothing about the request"
    ).toBe(true);

    server.holdUsage();
    await page
      .locator(`[aria-label="${THIRTY_DAY_RANGE_LABEL}"]:visible`)
      .click();
    await expect.poll(() => server.heldUsageCount()).toBeGreaterThan(0);

    await assert({ page, server });
  });
}

async function withLaunchedSessionsApp(
  { graded = true, slug }: { graded?: boolean; slug: string },
  body: (context: { page: Page; server: SessionsCloudServer }) => Promise<void>
): Promise<void> {
  const claudeHome = fs.mkdtempSync(path.join(os.tmpdir(), `${slug}-claude-`));
  const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), `${slug}-codex-`));
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `${slug}-udd-`));
  const server = await startSessionsCloudServer();
  server.setComparisonGraded(graded);

  try {
    await initializeDesktopProfileSchema(userDataDir);
    await waitForBranchesSchema(userDataDir);

    const { page, pageErrors, cleanup } = await launchAuthenticatedDesktopApp({
      cloudReadReadiness: drainedCloudReadReadiness(),
      beforeLaunch: (launchUserDataDir) => {
        seedDesktopSettings(launchUserDataDir, {
          activeConfigId: slug,
          apiOrigin: server.origin,
          cloudConnectionEnabled: true,
          savedConfigs: [
            {
              apiOrigin: server.origin,
              gatewayId: AUTHENTICATED_GATEWAY_ID,
              id: slug,
              name: "Sessions summary comparison E2E",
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

      await body({ page, server });
      expect(pageErrors).toEqual([]);
    } finally {
      server.releaseUsage();
      await server.close();
      await cleanup();
    }
  } finally {
    await server.close();
    fs.rmSync(claudeHome, { force: true, recursive: true });
    fs.rmSync(codexHome, { force: true, recursive: true });
    fs.rmSync(userDataDir, { force: true, recursive: true });
  }
}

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

async function startSessionsCloudServer(): Promise<SessionsCloudServer> {
  let holding = false;
  let comparisonOptIn = false;
  let graded = true;
  const held: (() => void)[] = [];

  const server = createServer((request, response) => {
    Promise.resolve(routeSessionsRequest(request, response)).catch(() => {
      response.destroy();
    });
  });

  const sockets = new Set<Socket>();
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });

  function routeSessionsRequest(
    request: IncomingMessage,
    response: ServerResponse
  ): Promise<void> | void {
    if (routeDesktopSessionRefresh(request, response)) {
      return;
    }
    const requestUrl = new URL(request.url ?? "/", REQUEST_ORIGIN);
    if (request.method !== "GET") {
      writeNotFound(response);
      return;
    }
    if (requestUrl.pathname === "/agent-sessions/usage") {
      const compared =
        requestUrl.searchParams.get("comparison") ===
        AgentSessionComparisonMode.Prior;
      comparisonOptIn = comparisonOptIn || compared;
      return answerUsage(response, compared);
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

  async function answerUsage(
    response: ServerResponse,
    compared: boolean
  ): Promise<void> {
    if (holding) {
      await new Promise<void>((resolve) => {
        held.push(resolve);
      });
    }
    writeApiResult(response, usageFixture(compared, graded));
  }

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  server.unref();
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("The Sessions cloud stand-in did not bind.");
  }
  return {
    heldUsageCount: () => held.length,
    holdUsage: () => {
      holding = true;
    },
    origin: `http://127.0.0.1:${address.port}`,
    releaseUsage: () => {
      holding = false;
      for (const resolve of held.splice(0)) {
        resolve();
      }
    },
    sawComparisonOptIn: () => comparisonOptIn,
    setComparisonGraded: (next: boolean) => {
      graded = next;
    },
    close: () =>
      new Promise<void>((resolve, rejectClose) => {
        for (const socket of sockets.values()) {
          socket.destroy();
        }
        sockets.clear();
        if (!server.listening) {
          resolve();
          return;
        }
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

function usageFixture(
  compared: boolean,
  graded: boolean
): AgentSessionUsageSummary {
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
            deltas: graded
              ? { [AgentSessionComparisonMetric.Sessions]: SESSIONS_DELTA_PCT }
              : {},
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
