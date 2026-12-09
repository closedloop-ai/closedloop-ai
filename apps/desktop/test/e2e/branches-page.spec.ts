import fs from "node:fs";
import type { ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  type BranchAnalytics,
  BranchKpiState,
  type BranchListResponse,
  BranchViewerScope,
} from "@repo/api/src/types/branch.ts";
import {
  BranchListCapability,
  type BranchListServerPageSize,
  isBranchListServerPageSize,
} from "@repo/api/src/types/branch-list-contract.ts";
import { ReadSource } from "@repo/api/src/types/read-source.ts";
import {
  LIST_TOOLBAR_FILTER_LABEL,
  LIST_TOOLBAR_SEARCH_LABEL,
} from "@repo/app/shared/components/list-toolbar-copy.ts";
import { makeBranchRow } from "../../../../e2e/helpers/branches-surface-fixtures";
import { openFilterFieldMenu } from "../../../../e2e/helpers/table-toolbar-popover";
import { DesktopAuthStatus } from "../../src/shared/contracts.js";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import {
  AUTHENTICATED_GATEWAY_ID,
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  createAuthenticatedDesktopSessionRecord,
  startAuthenticatedBranchCloudServer,
} from "./helpers/branch-details-authenticated-cloud";
import {
  emptyBranchListFacets,
  headlineCard,
  unavailableKpi,
  writeJson,
} from "./helpers/branches-cloud-fixture";
import { expectFixtureInsideDefaultDateWindow } from "./helpers/date-window-fixture-guard";
import {
  drainedCloudReadReadiness,
  gotoHash,
  gotoNav,
  launchDesktopApp,
  seedDesktopSettings,
} from "./helpers/desktop-app";
import {
  seedNoPullRequestBranch,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";

const SERVER_PAGE_REPOSITORY = "closedloop-e2e/server-page";
const DAY_MS = 24 * 60 * 60 * 1000;

test.describe("Branches page", () => {
  test("AC-1 AC-2 AC-4 AC-7 AC-8 keeps three numbered destinations during a held Desktop page read", async () => {
    test.setTimeout(300_000);
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-branches-pager-stability-udd-")
    );
    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-branches-pager-stability-claude-")
    );
    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-branches-pager-stability-codex-")
    );
    const heldOffsets = new Set<number>();
    const heldResponses: HeldBranchPageResponse[] = [];
    const server = await startAuthenticatedBranchCloudServer({
      analyticsFactory: unavailableBranchAnalytics,
      extraRoutes: (request, response) => {
        const url = new URL(request.url ?? "/", "http://127.0.0.1");
        if (request.method !== "GET" || url.pathname !== "/branches") {
          return false;
        }
        const offset = Number(url.searchParams.get("offset"));
        const limit = Number(url.searchParams.get("limit"));
        if (
          !Number.isSafeInteger(offset) ||
          offset < 0 ||
          !isBranchListServerPageSize(limit)
        ) {
          response.statusCode = 400;
          response.end(
            JSON.stringify({ success: false, error: "invalid page" })
          );
          return true;
        }
        if (heldOffsets.has(offset)) {
          heldResponses.push({ limit, offset, response });
        } else {
          writeJson(response, branchPagerResponse(offset, limit));
        }
        return true;
      },
    });
    try {
      const launched = await launchAuthenticatedDesktopApp({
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
            activeConfigId: PAGER_PROFILE_ID,
            apiOrigin: server.origin,
            cloudConnectionEnabled: true,
            savedConfigs: [
              {
                apiOrigin: server.origin,
                gatewayId: AUTHENTICATED_GATEWAY_ID,
                id: PAGER_PROFILE_ID,
                name: "Branches Pager E2E",
                webAppOrigin: "http://127.0.0.1:3000",
              },
            ],
          });
        },
      });
      try {
        await expect
          .poll(() =>
            launched.page.evaluate(() =>
              window.desktopApi.getDesktopAuthState()
            )
          )
          .toMatchObject({
            organizationId: AUTHENTICATED_ORGANIZATION_ID,
            status: DesktopAuthStatus.Authenticated,
            userId: AUTHENTICATED_USER_ID,
          });
        await gotoHash(launched.page, "/branches");
        await expect(launched.page.getByText("1–25 of 51")).toBeVisible({
          timeout: 30_000,
        });
        const paginationBand = launched.page.getByTestId(
          "grid-table-pagination-band"
        );
        const pager = paginationBand
          .locator('[aria-label="pagination"]:visible')
          .first();
        const numbered = pager.locator(
          '[data-slot="pagination-link"]:not([aria-label])'
        );
        await expect(numbered.last()).toHaveText("3");

        heldOffsets.add(PAGER_PAGE_SIZE);
        await pager.getByLabel("Go to next page").click();
        await waitForHeldBranchPage(heldResponses, PAGER_PAGE_SIZE);
        await expect(numbered.last()).toHaveText("3");
        await expect(numbered.last()).toHaveAttribute("aria-disabled", "true");

        await expect(paginationBand.getByRole("status")).toHaveCount(1);
        await expect(paginationBand.getByText("1–25 of 51")).toBeHidden();
        await expect(paginationBand.getByText("1–25 of 51")).toHaveCSS(
          "visibility",
          "hidden"
        );
        heldOffsets.delete(PAGER_PAGE_SIZE);
        releaseHeldBranchPages(heldResponses, PAGER_PAGE_SIZE);
        await expect(launched.page.getByText("26–50 of 51")).toBeVisible();
        await expect(
          launched.page.getByRole("link", {
            exact: true,
            name: "iss-13474-page-25",
          })
        ).toBeVisible();

        heldOffsets.add(PAGER_PAGE_SIZE * 2);
        await pager.getByLabel("Go to next page").click();
        await waitForHeldBranchPage(heldResponses, PAGER_PAGE_SIZE * 2);
        await expect(numbered.last()).toHaveText("3");
        await expect(numbered.last()).toHaveAttribute("aria-disabled", "true");
        heldOffsets.delete(PAGER_PAGE_SIZE * 2);
        releaseHeldBranchPages(heldResponses, PAGER_PAGE_SIZE * 2);
        await expect(launched.page.getByText("51–51 of 51")).toBeVisible();

        await launched.page.reload();
        await expect(launched.page.getByText("51–51 of 51")).toBeVisible();
        heldOffsets.add(PAGER_PAGE_SIZE);
        await pager.getByLabel("Go to previous page").click();
        await waitForHeldBranchPage(heldResponses, PAGER_PAGE_SIZE);
        await expect(numbered.last()).toHaveText("3");
        await expect(numbered.last()).toHaveAttribute("aria-disabled", "true");
        heldOffsets.delete(PAGER_PAGE_SIZE);
        releaseHeldBranchPages(heldResponses, PAGER_PAGE_SIZE);
        await expect(launched.page.getByText("26–50 of 51")).toBeVisible();
        expect(launched.pageErrors).toEqual([]);
      } finally {
        releaseHeldBranchPages(heldResponses);
        await launched.cleanup();
      }
    } finally {
      await server.close();
      fs.rmSync(userDataDir, { recursive: true, force: true });
      fs.rmSync(claudeHome, { recursive: true, force: true });
      fs.rmSync(codexHome, { recursive: true, force: true });
    }
  });

  test("navigating to Branches renders without page errors", async () => {
    const { page, pageErrors, cleanup } = await launchDesktopApp({
      userDataPrefix: "desktop-branches-e2e-",
    });

    try {
      await gotoNav(page, "branches");

      await expect(headlineCard(page)).toBeVisible({
        timeout: 15_000,
      });

      await expect(
        page.getByText("agent/repo-overrides-workspace-config")
      ).toHaveCount(0);

      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  });

  test("server pagination renders by default with 25 rows then the exact final page", async () => {
    test.setTimeout(180_000);
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-branches-page-server-udd-")
    );
    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-branches-page-server-claude-")
    );
    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-branches-page-server-codex-")
    );
    const env = {
      CLAUDE_HOME: claudeHome,
      CODEX_HOME: codexHome,
    };
    try {
      const first = await launchDesktopApp({
        env,
        keepUserDataDir: true,
        userDataDir,
      });
      try {
        await waitForBranchesSchema(userDataDir);
      } finally {
        await first.cleanup();
      }
      const activityAt = recentActivityAt();
      expectSeedInsideDefaultWindow(activityAt);

      for (let index = 0; index < 26; index += 1) {
        const suffix = String(index).padStart(2, "0");
        await seedNoPullRequestBranch(
          userDataDir,
          {
            repoFullName: SERVER_PAGE_REPOSITORY,
            branchName: `iss-4656-page-${suffix}`,
            sessionId: `iss-4656-page-session-${suffix}`,
            activityAt,
          },
          { sessionLastActivityAt: activityAt }
        );
      }
      const second = await launchDesktopApp({
        env,
        keepUserDataDir: true,
        userDataDir,
      });
      try {
        await second.page.evaluate(() => {
          globalThis.location.hash = "#/branches?page=99";
        });
        const finalPageReadout = second.page.getByText("26–26 of 26");
        const fatalError = second.page.getByRole("heading", {
          name: "Something went wrong",
        });
        await expect(finalPageReadout.or(fatalError)).toBeVisible({
          timeout: 30_000,
        });
        if (await fatalError.isVisible()) {
          throw new Error(
            second.pageErrors.map((error) => error.stack).join("\n") ||
              "Desktop Branches reached the fatal error boundary"
          );
        }
        await expect(
          second.page.getByRole("link", {
            name: "iss-4656-page-25",
            exact: true,
          })
        ).toBeVisible();
        await second.page.getByRole("button", { name: "Name" }).click();
        await expect(second.page.getByText("1–25 of 26")).toBeVisible({
          timeout: 30_000,
        });
        await second.page.getByLabel("Go to next page").click();
        await expect(second.page.getByText("26–26 of 26")).toBeVisible({
          timeout: 30_000,
        });
        // ISS-13102: the shared toolbar has no search box.
        await expect(
          second.page.getByRole("textbox", {
            name: LIST_TOOLBAR_SEARCH_LABEL,
            exact: true,
          })
        ).toHaveCount(0);
        const fields = await openFilterFieldMenu(
          second.page,
          LIST_TOOLBAR_FILTER_LABEL
        );
        await fields.getByRole("menuitem", { name: "Status" }).click();

        await second.page.getByRole("menuitem", { name: "Draft" }).click();
        await second.page.keyboard.press("Escape");
        await expect(second.page.getByText("1–25 of 26")).toBeVisible({
          timeout: 30_000,
        });
        expect(second.pageErrors).toEqual([]);
      } finally {
        await second.cleanup();
      }
    } finally {
      fs.rmSync(userDataDir, { recursive: true, force: true });
      fs.rmSync(claudeHome, { recursive: true, force: true });
      fs.rmSync(codexHome, { recursive: true, force: true });
    }
  });
});

function recentActivityAt(): string {
  return new Date(Date.now() - DAY_MS).toISOString();
}

async function waitForHeldBranchPage(
  heldResponses: HeldBranchPageResponse[],
  offset: number
): Promise<void> {
  await expect
    .poll(
      () =>
        heldResponses.filter(
          (held) => held.offset === offset && held.limit === PAGER_PAGE_SIZE
        ).length
    )
    .toBeGreaterThan(0);
}

function releaseHeldBranchPages(
  heldResponses: HeldBranchPageResponse[],
  offset?: number
): void {
  const remaining: HeldBranchPageResponse[] = [];
  for (const held of heldResponses.splice(0)) {
    if (offset === undefined || held.offset === offset) {
      writeJson(held.response, branchPagerResponse(held.offset, held.limit));
    } else {
      remaining.push(held);
    }
  }
  heldResponses.push(...remaining);
}

function branchPagerResponse(
  offset: number,
  limit: BranchListServerPageSize
): BranchListResponse {
  const items = PAGER_ROWS.slice(offset, offset + limit);
  return {
    facets: emptyBranchListFacets(),
    hasMore: offset + items.length < PAGER_ROWS.length,
    items,
    pageInfo: {
      capability: BranchListCapability.ServerPaginationV1,
      limit,
      now: new Date().toISOString(),
      offset,
      requestedOffset: offset,
    },
    readSource: ReadSource.Cloud,
    total: PAGER_ROWS.length,
    viewerScope: BranchViewerScope.Organization,
  };
}

function unavailableBranchAnalytics(): BranchAnalytics {
  const unavailable = unavailableKpi();
  return {
    activeBranchCount: unavailable,
    activePrCount: unavailable,
    buildVsReworkSplit: {
      buildPct: null,
      reworkPct: null,
      state: BranchKpiState.Unavailable,
    },
    leadTimeForChangeMs: unavailable,
    locPerDollar: unavailable,
    medianPrSize: unavailable,
    medianTimeToMergeMs: unavailable,
    mergeRate: unavailable,
    mergedCount: unavailable,
    totalSpendUsd: unavailable,
    viewerScope: BranchViewerScope.Organization,
  };
}

function expectSeedInsideDefaultWindow(activityAt: string): void {
  expectFixtureInsideDefaultDateWindow(activityAt, "Seeded branch activityAt");
}

const PAGER_PAGE_SIZE = 25;
const PAGER_PROFILE_ID = "branches-pager-stability-e2e-profile";
const PAGER_ROWS = Array.from({ length: 51 }, (_, index) => {
  const suffix = String(index).padStart(2, "0");
  const id = `10000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
  return makeBranchRow({
    branchName: `iss-13474-page-${suffix}`,
    id,
    sessionIds: [`${id}-session`],
  });
});

type HeldBranchPageResponse = {
  limit: BranchListServerPageSize;
  offset: number;
  response: ServerResponse;
};
