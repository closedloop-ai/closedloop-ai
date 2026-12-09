import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import type { BranchPageDetail } from "@repo/api/src/types/branch.ts";
import { CommentSurface } from "@repo/api/src/types/comment.ts";
import { CommentPolicyKey } from "@repo/api/src/types/comment-capabilities.ts";
import type { ArtifactCommentsResponse } from "@repo/api/src/types/comment-thread-dto.ts";
import { BRANCH_DETAIL_TAB_PARAM } from "@repo/api/src/types/notification-routes.ts";
import {
  BRANCH_ARTIFACT_TAB_ALIASES,
  BRANCH_ARTIFACT_TABS,
} from "@repo/app/branches/components/branch-artifact-routing.ts";
import { BRANCH_UNAVAILABLE_LABEL } from "@repo/app/branches/components/branch-unavailable-value.tsx";
import {
  capabilitiesFor,
  makeComment,
  makeThread,
} from "@repo/app/shared/components/comments/comments-pane.fixtures.ts";
import {
  ARTIFACT_DETAIL_TAB_LABELS,
  ArtifactDetailTab,
} from "@repo/app/shared/lib/artifact-detail-tab.ts";
import {
  ARTIFACT_COMMENT_PARAM,
  DEFAULT_TAB_PARAM,
} from "@repo/app/shared/lib/detail-route-params.ts";
import { expectArtifactCanvasCardAtPanelEdge } from "../../../../e2e/helpers/branch-artifact-canvas-card";
import { BRANCH_ACTIVITY_THREAD_ID } from "../../../../e2e/helpers/branch-details-comprehensive-activity";
import {
  BRANCH_ID,
  detailFor,
} from "../../../../e2e/helpers/branch-details-comprehensive-data";
import {
  BranchDetailsProjectRow,
  expectBranchDetailsOrder,
} from "../../../../e2e/helpers/branch-details-order";
import {
  type DesktopAuthState,
  DesktopAuthStatus,
} from "../../src/shared/contracts.js";
import { MIN_WINDOW_WIDTH } from "../../src/shared/window-defaults.js";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import {
  AUTHENTICATED_GATEWAY_ID,
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  type AuthenticatedBranchCloudServer,
  createAuthenticatedDesktopSessionRecord,
  startAuthenticatedBranchCloudServer,
  writeApiResult,
} from "./helpers/branch-details-authenticated-cloud";
import {
  drainedCloudReadReadiness,
  gotoHash,
  seedDesktopFeatureFlags,
  seedDesktopSettings,
} from "./helpers/desktop-app";

const LEADING_HASH = /^#/;

const PROFILE_ID = "iss-10797-branch-detail-shell-profile";
const NARROW_VIEWPORT = { height: 800, width: MIN_WINDOW_WIDTH };
const WIDE_VIEWPORT = { height: 900, width: 1440 };
const ACTIVITY_THREAD_BODY = "The comment the Activity row links to";
const UNIFIED_COMMENTS_PATH = /^\/artifacts\/([^/]+)\/comments$/;
const COMMENTS_TOGGLE = /^(Show|Hide) comments rail$/;

declare global {
  // biome-ignore lint/style/useConsistentTypeDefinitions: Global DOM Window must be interface-merged; a type alias cannot augment it.
  interface Window {
    desktopApi: {
      getDesktopAuthState: () => Promise<DesktopAuthState>;
    };
  }
}

test("Branch shared shell routes desktop tabs through renderer history", async () => {
  test.setTimeout(240_000);

  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "iss-10797-claude-")
  );
  const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), "iss-10797-codex-"));
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "iss-10797-udd-"));
  let lineCounts: Pick<BranchPageDetail, "additions" | "deletions"> | null =
    null;
  const server = await startAuthenticatedBranchCloudServer({
    detailFactory: (pullRequestNumber) => ({
      ...detailFor(pullRequestNumber),
      artifactId: BRANCH_ID,
      ...(lineCounts ?? {}),
    }),
    extraRoutes: routeUnifiedComments,
  });

  try {
    const { page, pageErrors, cleanup } = await launchAuthenticatedDesktopApp({
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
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
              name: "ISS-10797 Branch Detail Shell E2E",
              webAppOrigin: "http://127.0.0.1:3000",
            },
          ],
        });
        seedDesktopFeatureFlags(launchUserDataDir, {});
      },
      cloudReadReadiness: drainedCloudReadReadiness(),
      env: {
        CLAUDE_HOME: claudeHome,
        CL_AUTH_API_ORIGIN: server.origin,
        CODEX_HOME: codexHome,
      },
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

      await expectBranchDetailRequestBudget(page, server);
      await expectShellTabHistory(page);
      await expectLegacyTabAliases(page);
      await expectActivityCommentOpensItsThread(page);
      await expectChangesRowWithoutLineCounts(page, () => {
        lineCounts = { additions: null, deletions: null };
      });

      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  } finally {
    await server.close();
    fs.rmSync(userDataDir, { force: true, recursive: true });
    fs.rmSync(claudeHome, { force: true, recursive: true });
    fs.rmSync(codexHome, { force: true, recursive: true });
  }
});

async function expectShellTabHistory(page: Page): Promise<void> {
  await gotoHash(page, `/branches/${BRANCH_ID}`);
  const artifact = shellPanel(page, ArtifactDetailTab.Artifact);
  const selector = artifact.getByRole("combobox", { name: "Pull request" });
  await expect(selector).toBeVisible({ timeout: 30_000 });
  const mountedCanvas = await selector.elementHandle();
  await expectPerTabCommentsToggle(page);

  await expectArtifactCanvasCardAtPanelEdge(page, artifact, "Branch");

  await shellTab(page, ArtifactDetailTab.Details).click();
  await expect(
    shellPanel(page, ArtifactDetailTab.Details).getByRole("heading", {
      name: "Branch details",
    })
  ).toBeVisible();
  await expectBranchDetailsOrder(
    shellPanel(page, ArtifactDetailTab.Details),
    BranchDetailsProjectRow.AbsentFromProducer
  );

  await shellTab(page, ArtifactDetailTab.Sessions).click();
  await expect(shellPanel(page, ArtifactDetailTab.Sessions)).toBeVisible();

  await shellTab(page, ArtifactDetailTab.Activity).click();
  const activity = shellPanel(page, ArtifactDetailTab.Activity);
  await expect(
    activity.getByRole("list", { name: "Activity" }).getByRole("listitem")
  ).toHaveCount(2);
  await expect(
    activity.locator('[data-artifact-tab-state="unsupported"]')
  ).toHaveCount(0);
  const addressed = new URL(
    (
      await activity
        .getByRole("link", { name: "View comment" })
        .getAttribute("href")
    )?.replace(LEADING_HASH, "") ?? "",
    "https://desktop.invalid"
  );
  expect(addressed.pathname).toBe(`/branches/${BRANCH_ID}`);
  expect(addressed.searchParams.get(ARTIFACT_COMMENT_PARAM)).toBe(
    BRANCH_ACTIVITY_THREAD_ID
  );
  expect(addressed.searchParams.get(DEFAULT_TAB_PARAM)).toBe(
    ArtifactDetailTab.Sessions
  );

  await page.goBack();
  await expect(shellTab(page, ArtifactDetailTab.Sessions)).toHaveAttribute(
    "aria-selected",
    "true"
  );
  await page.goBack();
  await expect(shellTab(page, ArtifactDetailTab.Details)).toHaveAttribute(
    "aria-selected",
    "true"
  );
  await page.goBack();
  await expect(artifact).toBeVisible();
  expect(await mountedCanvas?.evaluate((node) => node.isConnected)).toBe(true);

  await page.setViewportSize(NARROW_VIEWPORT);
  for (const tab of BRANCH_ARTIFACT_TABS) {
    await expect(shellTab(page, tab)).toBeVisible();
  }
  await shellTab(page, ArtifactDetailTab.Details).click();
  await expect(shellTab(page, ArtifactDetailTab.Details)).toBeFocused();
  await shellTab(page, ArtifactDetailTab.Details).press("ArrowRight");
  await expect(
    shellTab(page, tabAfter(ArtifactDetailTab.Details))
  ).toBeFocused();
}

async function expectLegacyTabAliases(page: Page): Promise<void> {
  for (const [param, expected] of Object.entries(BRANCH_ARTIFACT_TAB_ALIASES)) {
    await gotoHash(
      page,
      `/branches/${BRANCH_ID}?${BRANCH_DETAIL_TAB_PARAM}=${param}`
    );
    await expect(shellTab(page, expected)).toHaveAttribute(
      "aria-selected",
      "true"
    );
  }
}

async function expectPerTabCommentsToggle(page: Page): Promise<void> {
  const toggle = page.getByRole("button", { name: COMMENTS_TOGGLE });
  await expect(toggle).toHaveCount(1);
  const before = await toggle.getAttribute("aria-pressed");
  await toggle.click();
  await expect(toggle).not.toHaveAttribute("aria-pressed", before ?? "");

  await shellTab(page, ArtifactDetailTab.Sessions).click();
  await expect(toggle).toHaveAttribute("aria-pressed", before ?? "");
  await shellTab(page, ArtifactDetailTab.Details).click();
  await expect(toggle).toHaveCount(0);
  await shellTab(page, ArtifactDetailTab.Artifact).click();
  await expect(toggle).not.toHaveAttribute("aria-pressed", before ?? "");
}

async function expectActivityCommentOpensItsThread(page: Page): Promise<void> {
  await page.setViewportSize(WIDE_VIEWPORT);
  await gotoHash(
    page,
    `/branches/${BRANCH_ID}?${BRANCH_DETAIL_TAB_PARAM}=${ArtifactDetailTab.Activity}`
  );
  await shellPanel(page, ArtifactDetailTab.Activity)
    .getByRole("link", { name: "View comment" })
    .click();

  await expect(shellTab(page, ArtifactDetailTab.Sessions)).toHaveAttribute(
    "aria-selected",
    "true"
  );
  const card = page.locator(`[data-thread-id="${BRANCH_ACTIVITY_THREAD_ID}"]`);
  await expect(card.getByText(ACTIVITY_THREAD_BODY)).toBeVisible();
  await expect(card.locator('[aria-current="true"]')).toHaveCount(1);
}

function routeUnifiedComments(
  request: IncomingMessage,
  response: ServerResponse
): boolean {
  const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
  const target = UNIFIED_COMMENTS_PATH.exec(pathname)?.[1];
  if (request.method !== "GET" || target === undefined) {
    return false;
  }
  const page: ArtifactCommentsResponse = {
    artifactId: target,
    capabilities: capabilitiesFor(CommentPolicyKey.NativeBranch),
    nextCursor: null,
    threads:
      target === BRANCH_ID
        ? [
            makeThread({
              anchor: null,
              artifactId: BRANCH_ID,
              comments: [
                makeComment({
                  body: ACTIVITY_THREAD_BODY,
                  threadId: BRANCH_ACTIVITY_THREAD_ID,
                }),
              ],
              id: BRANCH_ACTIVITY_THREAD_ID,
              surface: CommentSurface.BranchTimeline,
            }),
          ]
        : [],
  };
  writeApiResult(response, page);
  return true;
}

function shellTab(page: Page, tab: ArtifactDetailTab) {
  return page.getByRole("tab", {
    exact: true,
    name: ARTIFACT_DETAIL_TAB_LABELS[tab],
  });
}

function shellPanel(page: Page, tab: ArtifactDetailTab) {
  return page.getByRole("tabpanel", {
    exact: true,
    name: ARTIFACT_DETAIL_TAB_LABELS[tab],
  });
}

function tabAfter(
  tab: (typeof BRANCH_ARTIFACT_TABS)[number]
): (typeof BRANCH_ARTIFACT_TABS)[number] {
  const index = BRANCH_ARTIFACT_TABS.indexOf(tab);
  return BRANCH_ARTIFACT_TABS[(index + 1) % BRANCH_ARTIFACT_TABS.length];
}

async function expectBranchDetailRequestBudget(
  page: Page,
  server: AuthenticatedBranchCloudServer
) {
  await page.clock.install();
  await gotoHash(page, `/branches/${BRANCH_ID}`);
  await expect(
    page.getByRole("combobox", { name: "Pull request" })
  ).toBeVisible({ timeout: 30_000 });
  const detailReads = () =>
    server.requests.filter(
      (request) => request.pathname === `/branches/${BRANCH_ID}`
    ).length;
  expect(detailReads()).toBe(1);
  await page.clock.runFor(120_001);
  await page.evaluate(() => {
    window.dispatchEvent(new Event("visibilitychange"));
    window.setTimeout(() => {
      document.body.dataset.branchFreshnessBarrier = "settled";
    }, 0);
  });
  await page.clock.runFor(1);
  await expect(page.locator("body")).toHaveAttribute(
    "data-branch-freshness-barrier",
    "settled"
  );
  expect(detailReads()).toBe(1);
  await page.clock.resume();
}

async function expectChangesRowWithoutLineCounts(
  page: Page,
  dropLineCounts: () => void
): Promise<void> {
  dropLineCounts();
  await page.reload();
  await gotoHash(
    page,
    `/branches/${BRANCH_ID}?${BRANCH_DETAIL_TAB_PARAM}=${ArtifactDetailTab.Details}`
  );
  const details = shellPanel(page, ArtifactDetailTab.Details);
  await expect(
    details.getByRole("heading", { name: "Branch details" })
  ).toBeVisible();
  await expect(
    details.locator('[data-details-field="pull-requests"]')
  ).toHaveCount(1);
  const changes = details.locator('[data-details-field="changes"]');
  await expect(changes).toHaveCount(1);
  await expect(changes).toContainText(BRANCH_UNAVAILABLE_LABEL);
}
