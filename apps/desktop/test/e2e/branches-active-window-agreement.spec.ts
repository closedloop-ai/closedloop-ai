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
  type BranchAnalytics,
  BranchKpiState,
  type BranchListResponse,
  type BranchRow,
  BranchStatus,
  BranchViewerScope,
} from "../../../../packages/api/src/types/branch";
import {
  BranchIdentityAvailability,
  BranchPersonProvider,
} from "../../../../packages/api/src/types/branch-identity";
import {
  type BranchListMetricBundle,
  BranchMetricAvailability,
  BranchMetricComparisonLabel,
  BranchMetricPeriod,
} from "../../../../packages/api/src/types/branch-metrics";
import { GitHubPRState } from "../../../../packages/api/src/types/github";
import { makeBranchServerPage } from "../../../../packages/app/branches/test-fixtures/branch-server-page-fixture";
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
  closeServer,
  headlineCard,
  unavailableKpi,
  writeJson,
} from "./helpers/branches-cloud-fixture";
import { expectFixtureInsideDefaultDateWindow } from "./helpers/date-window-fixture-guard";
import {
  drainedCloudReadReadiness,
  gotoNav,
  seedDesktopSettings,
} from "./helpers/desktop-app";

const PROFILE_ID = "branches-active-window-e2e-profile";
const CARD_VALUE_SELECTOR = '[data-slot="card-title"]';
const DAY_MS = 24 * 60 * 60 * 1000;
const NOW_MS = Date.now();
const NOW_ISO = new Date(NOW_MS - 60 * 60 * 1000).toISOString();
const METRIC_WINDOW_START_ISO = new Date(NOW_MS - 7 * DAY_MS).toISOString();
const METRIC_WINDOW_END_ISO = new Date(NOW_MS).toISOString();

const UNWINDOWED_ACTIVE = 769;
const WINDOWED_ACTIVE = 2;

test("the launched Desktop Branches headline counts the selected window's list", async () => {
  test.setTimeout(180_000);
  expectFixtureInsideDefaultDateWindow(NOW_ISO, "Seeded branch lastActivityAt");

  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-active-window-claude-")
  );
  const codexHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-active-window-codex-")
  );
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-active-window-udd-")
  );
  const server = await startActiveWindowCloudApiServer();

  try {
    const { page, pageErrors, cleanup } = await launchAuthenticatedDesktopApp({
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      cloudReadReadiness: drainedCloudReadReadiness(),
      userDataDir,
      env: {
        CLAUDE_HOME: claudeHome,
        CL_AUTH_API_ORIGIN: server.origin,
        CODEX_HOME: codexHome,
      },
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
              name: "Branches Active Window E2E",
              webAppOrigin: "http://127.0.0.1:3000",
            },
          ],
        });
      },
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

      await gotoNav(page, "branches");
      await expect(
        page.locator("header").getByText("Branches", { exact: true })
      ).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText(WINDOW_BRANCHES[0].branchName)).toBeVisible({
        timeout: 30_000,
      });

      const card = headlineCard(page);
      await expect(card).toHaveCount(1);
      await expect(card.locator(CARD_VALUE_SELECTOR)).toHaveText(
        String(WINDOW_BRANCHES.length),
        { timeout: 60_000 }
      );
      await expect(card.locator(CARD_VALUE_SELECTOR)).not.toHaveText(
        String(WINDOWED_ACTIVE)
      );
      await expect(card).not.toContainText(String(UNWINDOWED_ACTIVE));

      await page.screenshot({
        fullPage: true,
        path: test.info().outputPath("branches-active-window-desktop.png"),
      });
      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  } finally {
    await server.close();
    fs.rmSync(userDataDir, { force: true, recursive: true });
    fs.rmSync(codexHome, { force: true, recursive: true });
    fs.rmSync(claudeHome, { force: true, recursive: true });
  }
});

type ActiveWindowCloudApiServer = {
  origin: string;
  close: () => Promise<void>;
};

const WINDOW_BRANCHES: readonly BranchRow[] = [
  makeBranch({
    branchName: "feat/active-window-open-a",
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    prNumber: 12_309,
    status: BranchStatus.Open,
  }),
  makeBranch({
    branchName: "feat/active-window-open-b",
    id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    prNumber: 12_310,
    status: BranchStatus.Open,
  }),
  makeBranch({
    branchName: "feat/active-window-merged",
    id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    prNumber: 12_311,
    status: BranchStatus.Merged,
  }),
];

async function startActiveWindowCloudApiServer(): Promise<ActiveWindowCloudApiServer> {
  const server = createServer(async (request, response) => {
    try {
      await routeActiveWindowRequest(request, response);
    } catch (error) {
      response.statusCode = 500;
      writeJson(response, {
        error: error instanceof Error ? error.message : "unknown error",
      });
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Active window cloud API server did not bind to a port.");
  }
  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: () => closeServer(server),
  };
}

function routeActiveWindowRequest(
  request: IncomingMessage,
  response: ServerResponse
): void {
  const requestUrl = new URL(request.url ?? "/", "http://127.0.0.1");
  if (routeDesktopSessionRefresh(request, response)) {
    return;
  }
  if (request.method === "GET" && requestUrl.pathname === "/branches") {
    writeJson(response, listResponse());
    return;
  }
  if (
    request.method === "GET" &&
    requestUrl.pathname === "/branches/analytics"
  ) {
    writeJson(response, analyticsResponse());
    return;
  }
  if (
    request.method === "GET" &&
    requestUrl.pathname === "/integrations/github/repositories"
  ) {
    writeJson(response, []);
    return;
  }
  response.statusCode = 404;
  writeJson(response, { error: "not found" });
}

function listResponse(): BranchListResponse {
  return {
    ...makeBranchServerPage([...WINDOW_BRANCHES]),
    lifetimeSessionCostUsd: {},
    sessionBranchCount: {},
    sessionCostUsd: {},
  };
}

function analyticsResponse(): BranchAnalytics {
  const kpi = unavailableKpi();
  return {
    activeBranchCount: kpi,
    activePrCount: kpi,
    buildVsReworkSplit: {
      buildPct: null,
      reworkPct: null,
      state: BranchKpiState.Unavailable,
    },
    canonicalMetrics: divergentWindowBundle(),
    leadTimeForChangeMs: kpi,
    locPerDollar: kpi,
    medianPrSize: kpi,
    medianTimeToMergeMs: kpi,
    mergeRate: kpi,
    mergedCount: kpi,
    totalSpendUsd: kpi,
    viewerScope: BranchViewerScope.Organization,
  };
}

function divergentWindowBundle(): BranchListMetricBundle {
  const unavailable = {
    current: { state: BranchMetricAvailability.Unavailable, value: null },
  } as const;
  return {
    activeBranches: {
      current: {
        state: BranchMetricAvailability.Complete,
        value: UNWINDOWED_ACTIVE,
      },
    },
    aiSpendUsd: unavailable,
    canonicalLocPerDollar: unavailable,
    cohortSize: 1144,
    label: BranchMetricComparisonLabel.WeekOverWeek,
    lastActiveAt: {
      state: BranchMetricAvailability.Complete,
      value: NOW_ISO,
    },
    locPerDollar: unavailable,
    medianPrSize: unavailable,
    mergeRatePct: unavailable,
    period: BranchMetricPeriod.SevenDays,
    window: { endAt: METRIC_WINDOW_END_ISO, startAt: METRIC_WINDOW_START_ISO },
    windowScoped: {
      activeBranches: {
        current: {
          state: BranchMetricAvailability.Complete,
          value: WINDOWED_ACTIVE,
        },
      },
      aiSpendUsd: unavailable,
    },
  };
}

function makeBranch(options: {
  branchName: string;
  id: string;
  prNumber: number;
  status: BranchStatus;
}): BranchRow {
  const owner = "Alice Agent";
  return {
    additions: 400,
    ahead: 1,
    artifactId: options.id,
    baseBranch: "main",
    behind: 0,
    branchName: options.branchName,
    checksPassed: null,
    checksStatus: null,
    checksTotal: null,
    deletions: 100,
    estimatedCostUsd: 25,
    filesChanged: 6,
    id: options.id,
    lastActivityAt: NOW_ISO,
    multiPrWarning: false,
    owner,
    ownerIdentity: {
      availability: BranchIdentityAvailability.Complete,
      person: {
        displayName: owner,
        id: "alice-agent",
        login: "alice-agent",
        provider: BranchPersonProvider.GitHub,
      },
    },
    prNumber: options.prNumber,
    prState:
      options.status === BranchStatus.Merged
        ? GitHubPRState.Merged
        : GitHubPRState.Open,
    prTitle: `PR for ${options.branchName}`,
    prUrl: `https://github.com/acme/web/pull/${options.prNumber}`,
    repoFullName: "acme/web",
    reviewDecision: null,
    sessionIds: [`${options.id}-session`],
    status: options.status,
  };
}
