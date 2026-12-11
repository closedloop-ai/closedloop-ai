import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import {
  CollaboratorArtifactType,
  DirectCollaboratorSource,
  normalizeArtifactCollaboratorBatchResponse,
} from "@repo/api/src/types/artifact-collaborators.ts";
import {
  BranchPrCommentKind,
  encodeBranchId,
} from "@repo/api/src/types/branch.ts";
import {
  BranchCollaboratorSource,
  BranchIdentityAvailability,
} from "@repo/api/src/types/branch-identity.ts";
import {
  PROVIDER_COMMENT_STALE_LABEL,
  PROVIDER_COMMENT_UNRESOLVED_LABEL,
  providerCommentLinkLabel,
  providerKindLabel,
} from "@repo/app/branches/components/comments/branch-comment-provenance-labels.ts";
import { BRANCH_COMMENTS_READ_FAILED } from "@repo/app/branches/components/comments/branch-comments-model.ts";
import { artifactCollaboratorBatchFixture } from "@repo/app/shared/__tests__/fixtures/artifact-collaborators.ts";
import {
  COMMENTS_PANE_TITLE,
  TRACE_COMMENT_SELECTION_GUIDANCE,
} from "@repo/app/shared/components/comments/comments-pane-model.ts";
import {
  ARTIFACT_DETAIL_TAB_LABELS,
  ArtifactDetailTab,
} from "@repo/app/shared/lib/artifact-detail-tab.ts";
import axe from "axe-core";
import {
  ACTIVE_COMMENT,
  HISTORICAL_COMMENT,
  SESSION_NATIVE_COMMENT,
} from "../../../../e2e/helpers/branch-details-comprehensive-comments-trace";
import {
  ACTIVE_DESCRIPTION,
  ACTIVE_PR,
  BRANCH_ID,
  HISTORICAL_PR,
  PR_BODY_AUTOMATION_MARKER,
  REPOSITORY,
  withCompleteEmptyLinkedArtifacts,
  withUnavailableEmptyLinkedArtifacts,
} from "../../../../e2e/helpers/branch-details-comprehensive-data";
import { expectWcagAaClean } from "../../../../e2e/helpers/critical-wcag-aa";
import type { DesktopApi } from "../../src/renderer/types/desktop-api";
import {
  type DesktopAuthState,
  DesktopAuthStatus,
} from "../../src/shared/contracts.js";
import { MIN_WINDOW_WIDTH } from "../../src/shared/window-defaults.js";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import {
  AUTHENTICATED_ACCESS_TOKEN,
  AUTHENTICATED_GATEWAY_ID,
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  CLOUD_COLLABORATOR_ARTIFACT_IDS,
  createAuthenticatedDesktopSessionRecord,
  isAuthenticatedBranchRequest,
  startAuthenticatedBranchCloudServer,
} from "./helpers/branch-details-authenticated-cloud";
import {
  PROVIDER_AUTHOR_NAME,
  PROVIDER_REPLY_AUTHOR_NAME,
  providerDiscussionLink,
  routeUnifiedBranchComments,
  UNIFIED_SESSION_ID,
} from "./helpers/branch-details-unified-comments";
import {
  drainedCloudReadReadiness,
  gotoHash,
  gotoNav,
  launchDesktopApp,
  seedDesktopSettings,
  widenToAllTime,
} from "./helpers/desktop-app";
import {
  type BranchDetailsSeed,
  SEEDED_TURN_DURATION_MS,
  seedBranchDetails,
} from "./helpers/seed-branch-details-db";
import { waitForBranchesSchema } from "./helpers/seed-branches-db";

const NARROW_VIEWPORT = { height: 844, width: MIN_WINDOW_WIDTH };
const OLDER_PULL_REQUEST_OPTION = /#4473/;
const LOCAL_ACTIVE_PULL_REQUEST_OPTION = /#4474/;
const ACTIVE_PULL_REQUEST_OPTION = new RegExp(`#${ACTIVE_PR}.*Open`);
const RAN_ONE_TOOL = /Ran 1 tool/;
const TURN_DURATION_ROW = /TurnDuration/;
const REFRESH_NAME = /refresh/i;
const SCREEN_READER_ONLY_CLASS = /sr-only/;
const CLAMPED_CLASS_PATTERN = /clamped/;
const SINGULAR_FILE_COUNT_PATTERN = /\b1 file\b/;
const TIMING_DISCLOSURE = /Timing is unavailable for session-rework/;
const TIMELINE_AXE_SCOPE = "section.bq-act";
const PROVIDER_THREAD = '[data-thread-id^="gh-"]';
const PROVIDER_MUTATION_ACTION =
  /create|reply|edit|delete|react|resolve|unresolve|jump to (file|line)|file anchor/i;

declare global {
  // biome-ignore lint/style/useConsistentTypeDefinitions: Global DOM Window must be interface-merged; a type alias cannot augment it.
  interface Window {
    desktopApi: {
      getDesktopAuthState: () => Promise<DesktopAuthState>;
    };
  }
}
const SEED: BranchDetailsSeed = {
  repoFullName: "closedloop-ai/closedloop-ai",
  branchName: "feat/fea-4473-comprehensive-branch-details",
  sessionId: "iss-4473-branch-details-session",
  mergedPullRequest: {
    number: 4473,
    title: "Ship the historical Branch Details foundation",
    mergedAt: "2026-08-04T15:00:00.000Z",
  },
  activePullRequest: {
    number: 4474,
    title: "Complete the active Branch Details review",
    openedAt: "2026-08-05T16:00:00.000Z",
  },
};

test.describe("Branch Details", () => {
  test("renders the default-on local route truthfully at the minimum Desktop width", async () => {
    test.setTimeout(180_000);

    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "branch-details-claude-")
    );
    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "branch-details-codex-")
    );
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "branch-details-udd-")
    );
    const env = {
      CLAUDE_HOME: claudeHome,
      CODEX_HOME: codexHome,
    };

    try {
      const migrationLaunch = await launchDesktopApp({
        env,
        keepUserDataDir: true,
        userDataDir,
      });
      try {
        await waitForBranchesSchema(userDataDir);
      } finally {
        await migrationLaunch.cleanup();
      }

      await seedBranchDetails(userDataDir, SEED);

      const { page, pageErrors, cleanup } = await launchDesktopApp({
        env,
        keepUserDataDir: true,
        userDataDir,
      });
      try {
        await openSeededBranch(page);
        await expectBranchIdentityAndForbiddenChrome(page);
        const localCollaborators = await page.evaluate(
          async (id) =>
            (
              await (window.desktopApi as DesktopApi).branchesApi.detail({
                id,
                skipCloudHydration: true,
              })
            )?.collaborators,
          encodeBranchId({
            repoFullName: SEED.repoFullName,
            branchName: SEED.branchName,
          })
        );
        expect(localCollaborators).toEqual({
          availability: BranchIdentityAvailability.Unavailable,
          people: [],
          sources: {
            [DirectCollaboratorSource.Creator]:
              BranchIdentityAvailability.Unavailable,
            [DirectCollaboratorSource.Interactions]:
              BranchIdentityAvailability.Unavailable,
            [DirectCollaboratorSource.Comments]:
              BranchIdentityAvailability.Unavailable,
            [BranchCollaboratorSource.PullRequestAuthors]:
              BranchIdentityAvailability.Unavailable,
            [BranchCollaboratorSource.Pushes]:
              BranchIdentityAvailability.Unavailable,
            [BranchCollaboratorSource.PullRequestComments]:
              BranchIdentityAvailability.Unavailable,
            [BranchCollaboratorSource.BranchComments]:
              BranchIdentityAvailability.Unavailable,
            [BranchCollaboratorSource.SessionComments]:
              BranchIdentityAvailability.Unavailable,
          },
        });

        const pullRequestSelector = page.getByRole("combobox", {
          name: "Pull request",
        });
        await expect(pullRequestSelector).toHaveAttribute(
          "data-placeholder",
          ""
        );
        await pullRequestSelector.click();
        await page
          .getByRole("option", { name: LOCAL_ACTIVE_PULL_REQUEST_OPTION })
          .click();
        await expect(pullRequestSelector).toContainText("#4474");
        const activePullRequestRegion = page.getByRole("region", {
          name: "Branch and pull request #4474 evidence",
        });
        await expect(activePullRequestRegion).toBeVisible();

        await expectMetricAndLocalEvidence(page, 4474);
        await expectWcagAaClean(page, axe.source, { criticalOnly: true });
        await expectUnavailableLocalComments(page);

        await pullRequestSelector.click();
        await page
          .getByRole("option", { name: OLDER_PULL_REQUEST_OPTION })
          .click();
        await expect(pullRequestSelector).toContainText("#4473");
        const mergedPullRequestRegion = page.getByRole("region", {
          name: "Branch and pull request #4473 evidence",
        });
        await expect(mergedPullRequestRegion).toBeVisible();
        await expectMetricAndLocalEvidence(page, 4473);

        await page
          .getByRole("tab", {
            exact: true,
            name: ARTIFACT_DETAIL_TAB_LABELS[ArtifactDetailTab.Sessions],
          })
          .click();
        await expect(
          page.getByText("PR timeline", { exact: false })
        ).toBeVisible();
        await expect(
          page.getByText("Combined session trace", { exact: false })
        ).toBeVisible();
        await page.getByRole("button", { name: RAN_ONE_TOOL }).click();
        await expect(
          page.getByText("Seeded substantive tool invocation")
        ).toBeVisible();
        await expectNoTurnDurationRow(page);
        await expect(page.getByText("Lanes", { exact: true })).toHaveCount(0);
        await expectWcagAaClean(page, axe.source, { criticalOnly: true });

        await page.setViewportSize(NARROW_VIEWPORT);
        await expectNoHorizontalOverflow(page);

        await page
          .getByRole("tab", {
            exact: true,
            name: ARTIFACT_DETAIL_TAB_LABELS[ArtifactDetailTab.Artifact],
          })
          .click();
        const commentsToggle = page.getByRole("button", {
          name: COMMENTS_RAIL_TOGGLE,
        });
        await expect(commentsToggle).toHaveAccessibleName("Show comments rail");
        await expect(commentsToggle).toHaveAttribute("aria-expanded", "false");
        await commentsToggle.click();
        await expect(
          page.getByRole("button", {
            includeHidden: true,
            name: COMMENTS_RAIL_TOGGLE,
          })
        ).toHaveAttribute("aria-expanded", "true");
        await expect(page.getByRole("dialog")).toBeVisible();
        await expectWcagAaClean(page, axe.source, { criticalOnly: true });
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await expect(commentsToggle).toHaveAccessibleName("Show comments rail");
        await expect(commentsToggle).toBeFocused();

        await pullRequestSelector.scrollIntoViewIfNeeded();
        await pullRequestSelector.focus();
        await expect(pullRequestSelector).toBeFocused();
        await pullRequestSelector.press("Enter");
        await expect(page.getByRole("listbox")).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(pullRequestSelector).toBeFocused();
        await expectNoHorizontalOverflow(page);

        expect(pageErrors).toEqual([]);
      } finally {
        await cleanup();
      }
    } finally {
      fs.rmSync(userDataDir, { recursive: true, force: true });
      fs.rmSync(claudeHome, { recursive: true, force: true });
      fs.rmSync(codexHome, { recursive: true, force: true });
    }
  });

  test("scans the authenticated cloud Branch Details path at desktop and narrow widths", async () => {
    test.setTimeout(180_000);

    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "branch-details-cloud-claude-")
    );
    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "branch-details-cloud-codex-")
    );
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "branch-details-cloud-udd-")
    );
    const server = await startAuthenticatedBranchCloudServer({
      detailProjector: (detail) => ({
        ...(detail.prNumber === ACTIVE_PR
          ? withUnavailableEmptyLinkedArtifacts(detail)
          : withCompleteEmptyLinkedArtifacts(detail)),
        artifactId: BRANCH_ID,
      }),
      extraRoutes: routeUnifiedBranchComments,
      timingIncomplete: true,
    });

    try {
      const { page, pageErrors, cleanup } = await launchAuthenticatedDesktopApp(
        {
          sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
          cloudReadReadiness: drainedCloudReadReadiness(),
          beforeLaunch: (launchUserDataDir) => {
            seedDesktopSettings(launchUserDataDir, {
              activeConfigId: "branch-details-cloud-profile",
              apiOrigin: server.origin,
              cloudConnectionEnabled: true,
              savedConfigs: [
                {
                  apiOrigin: server.origin,
                  gatewayId: AUTHENTICATED_GATEWAY_ID,
                  id: "branch-details-cloud-profile",
                  name: "Branch Details Cloud E2E",
                  webAppOrigin: "http://127.0.0.1:3000",
                },
              ],
            });
          },
          env: {
            CLAUDE_HOME: claudeHome,
            CL_AUTH_API_ORIGIN: server.origin,
            CODEX_HOME: codexHome,
          },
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
        await gotoHash(page, `/branches/${BRANCH_ID}`);
        for (const artifactType of [
          CollaboratorArtifactType.Session,
          CollaboratorArtifactType.Branch,
        ]) {
          const params = new URLSearchParams({ artifactType });
          for (const id of CLOUD_COLLABORATOR_ARTIFACT_IDS) {
            params.append("artifactIds", id);
          }
          const result = await page.evaluate(
            async (query) =>
              (window.desktopApi as DesktopApi).cloudApiFetch({
                path: `/artifacts/collaborators?${query}`,
                method: "GET",
              }),
            params.toString()
          );
          expect(result.kind).toBe("response");
          if (result.kind !== "response") {
            throw new Error(
              "Launched Desktop collaborator request failed at its Cloud bridge"
            );
          }
          expect(result.status).toBe(200);
          const envelope = JSON.parse(result.bodyText);
          expect(
            normalizeArtifactCollaboratorBatchResponse(
              envelope.data,
              artifactType
            )
          ).toEqual(
            artifactCollaboratorBatchFixture(
              artifactType,
              CLOUD_COLLABORATOR_ARTIFACT_IDS
            )
          );
          const request = server.requests.find(
            (entry) =>
              entry.pathname === "/artifacts/collaborators" &&
              new URLSearchParams(entry.search).get("artifactType") ===
                artifactType &&
              new URLSearchParams(entry.search)
                .getAll("artifactIds")
                .includes(CLOUD_COLLABORATOR_ARTIFACT_IDS[0])
          );
          expect(request?.method).toBe("GET");
          expect(request?.authorization).toBe(
            `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
          );
          expect(
            new URLSearchParams(request?.search).getAll("artifactIds")
          ).toEqual([...CLOUD_COLLABORATOR_ARTIFACT_IDS]);
        }
        await expect(
          page.getByRole("combobox", { name: "Pull request" })
        ).toBeVisible({ timeout: 30_000 });
        await expectAuthenticatedPrDescription(page);
        await expectUnavailableEmptyLinkedArtifacts(page, ACTIVE_PR);
        const activeRegion = page.getByRole("region", {
          name: `Branch and pull request #${ACTIVE_PR} evidence`,
        });
        await expect(
          activeRegion.getByText(SINGULAR_FILE_COUNT_PATTERN)
        ).toBeVisible();
        const commentsRail = page.getByRole("complementary", {
          name: COMMENTS_PANE_TITLE,
        });
        await expect(commentsRail).toBeVisible();
        await expect(commentsRail.getByText(ACTIVE_COMMENT)).toBeVisible();
        await expectProviderThread(commentsRail, ACTIVE_PR);
        await expect(commentsRail).not.toContainText("<sub>");
        await expect(commentsRail).not.toContainText("</sub>");
        await expect(commentsRail).not.toContainText("<sup>");
        await expect(commentsRail).not.toContainText("</sup>");
        await page.getByRole("combobox", { name: "Pull request" }).click();
        await page
          .getByRole("option", {
            name: new RegExp(`#${HISTORICAL_PR}.*Merged`),
          })
          .click();
        const historicalRegion = page.getByRole("region", {
          name: `Branch and pull request #${HISTORICAL_PR} evidence`,
        });
        await expect(
          historicalRegion.getByText("3d 20h", { exact: true })
        ).toBeVisible();
        await expect(commentsRail.getByText(HISTORICAL_COMMENT)).toBeVisible();
        await expectCompleteEmptyLinkedArtifacts(page, HISTORICAL_PR);
        await expect(commentsRail.getByText(ACTIVE_COMMENT)).toHaveCount(0);
        await expectProviderThread(commentsRail, HISTORICAL_PR);
        await expectWcagAaClean(page, axe.source, { criticalOnly: true });

        await page
          .getByRole("tab", {
            exact: true,
            name: ARTIFACT_DETAIL_TAB_LABELS[ArtifactDetailTab.Sessions],
          })
          .click();
        await expect(commentsRail.getByText(HISTORICAL_COMMENT)).toHaveCount(0);
        await expect(
          commentsRail.getByText(PROVIDER_AUTHOR_NAME, { exact: true })
        ).toHaveCount(0);
        await expect(commentsRail.locator(PROVIDER_THREAD)).toHaveCount(0);
        await expect(page.getByText("Combined session trace")).toBeVisible();
        await expect(
          commentsRail.getByText(SESSION_NATIVE_COMMENT)
        ).toBeVisible();
        expect(
          server.requests.some(
            (request) =>
              request.pathname === `/artifacts/${UNIFIED_SESSION_ID}/comments`
          )
        ).toBe(true);
        expect(
          server.requests.filter((request) =>
            request.pathname.endsWith("/trace-comments")
          )
        ).toHaveLength(0);

        const timeline = page.locator("section.bq-act", {
          hasText: "PR timeline",
        });
        const chartableCost = timeline
          .locator(".bq-stat > b")
          .getByText("$16.00*", { exact: true });
        await expect(chartableCost).toBeVisible();
        await expect(chartableCost).toHaveAccessibleDescription(
          TIMING_DISCLOSURE
        );
        await expect(timeline.getByText("6.67", { exact: true })).toBeVisible();
        await expect(
          timeline.getByText("60m 0s*", { exact: true })
        ).toHaveAccessibleDescription(TIMING_DISCLOSURE);
        await expect(timeline.getByText(TIMING_DISCLOSURE)).toBeVisible();
        await expect(timeline.getByText("$48.00", { exact: true })).toHaveCount(
          0
        );
        await expectWcagAaClean(page, axe.source, {
          scope: TIMELINE_AXE_SCOPE,
        });

        await page.getByRole("button", { name: "Hide comments rail" }).click();

        await page.setViewportSize(NARROW_VIEWPORT);
        await expect(chartableCost).toBeVisible();
        await expect(timeline.getByText(TIMING_DISCLOSURE)).toBeVisible();
        await expect(timeline.getByText("$48.00", { exact: true })).toHaveCount(
          0
        );
        await expectNoHorizontalOverflow(page);
        await expect(chartableCost).toHaveAccessibleDescription(
          TIMING_DISCLOSURE
        );
        await expectWcagAaClean(page, axe.source, {
          scope: TIMELINE_AXE_SCOPE,
        });
        await page
          .getByRole("tab", {
            exact: true,
            name: ARTIFACT_DETAIL_TAB_LABELS[ArtifactDetailTab.Artifact],
          })
          .click();
        await page.getByRole("combobox", { name: "Pull request" }).click();
        await page
          .getByRole("option", { name: ACTIVE_PULL_REQUEST_OPTION })
          .click();
        await expectAuthenticatedPrDescription(page);
        await expectNoHorizontalOverflow(page);
        await page.getByRole("button", { name: "Show comments rail" }).click();
        const commentsDialog = page.getByRole("dialog", {
          name: COMMENTS_PANE_TITLE,
        });
        await expect(commentsDialog).toBeVisible();
        await expectProviderThread(commentsDialog, ACTIVE_PR);
        await expectWcagAaClean(page, axe.source, { criticalOnly: true });

        await expect
          .poll(
            () => server.requests.filter(isAuthenticatedBranchRequest).length,
            {
              message:
                "Branch cloud reads should use the restored session token",
            }
          )
          .toBeGreaterThanOrEqual(4);
        const providerRequests = server.requests.filter(
          (request) => request.pathname === `/branches/${BRANCH_ID}/comments`
        );
        expect(providerRequests.length).toBeGreaterThanOrEqual(2);
        expect(
          providerRequests.every(
            (request) =>
              request.authorization === `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
          )
        ).toBe(true);
        const unifiedRequests = server.requests.filter(
          (request) => request.pathname === `/artifacts/${BRANCH_ID}/comments`
        );
        expect(unifiedRequests.length).toBeGreaterThanOrEqual(1);
        expect(
          unifiedRequests.every(
            (request) =>
              request.authorization === `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
          )
        ).toBe(true);
        const unauthorizedProviderResponse = await fetch(
          `${server.origin}/branches/${BRANCH_ID}/comments?repositoryFullName=${REPOSITORY}&pullRequestNumber=${ACTIVE_PR}`
        );
        expect(unauthorizedProviderResponse.status).toBe(401);
        expect(pageErrors).toEqual([]);
      } finally {
        await cleanup();
      }
    } finally {
      await server.close();
      fs.rmSync(userDataDir, { recursive: true, force: true });
      fs.rmSync(claudeHome, { recursive: true, force: true });
      fs.rmSync(codexHome, { recursive: true, force: true });
    }
  });
});

async function expectCompleteEmptyLinkedArtifacts(
  page: Page,
  pullRequestNumber: number
): Promise<void> {
  const deliveredRegion = page.locator("section.bq-ctx").filter({
    has: page.getByText("Linked artifacts", { exact: true }),
  });
  await expect(
    deliveredRegion.getByText("No linked artifacts.", { exact: true })
  ).toBeVisible();
  await expect(
    deliveredRegion.getByText("Linked artifacts are unavailable.", {
      exact: true,
    })
  ).toHaveCount(0);
  const selectedPullRequest = page.locator(".bq-ctx-pr");
  await expect(
    selectedPullRequest.getByText(`#${pullRequestNumber}`, { exact: true })
  ).toBeVisible();
  await expect(selectedPullRequest.getByRole("link")).toHaveAttribute(
    "href",
    `https://github.com/${REPOSITORY}/pull/${pullRequestNumber}`
  );
}

async function expectUnavailableEmptyLinkedArtifacts(
  page: Page,
  pullRequestNumber: number
): Promise<void> {
  const deliveredRegion = page.locator("section.bq-ctx").filter({
    has: page.getByText("Linked artifacts", { exact: true }),
  });
  await expect(
    deliveredRegion.getByText("Linked artifacts are unavailable.", {
      exact: true,
    })
  ).toBeVisible();
  await expect(
    deliveredRegion.getByText("No linked artifacts.", { exact: true })
  ).toHaveCount(0);
  await expect(
    deliveredRegion.getByText(
      "Linked artifact completeness could not be verified.",
      { exact: true }
    )
  ).toHaveCount(0);
  await expect(
    page.locator(".bq-ctx-pr").getByText(`#${pullRequestNumber}`, {
      exact: true,
    })
  ).toBeVisible();
}

async function openSeededBranch(page: Page): Promise<void> {
  await gotoNav(page, "branches");
  await expect(
    page.locator("header").getByText("Branches", { exact: true })
  ).toBeVisible({ timeout: 30_000 });
  await widenToAllTime(page);
  const branchLink = page
    .locator('a[href^="#/branches/"]')
    .filter({ hasText: SEED.branchName });
  await expect(branchLink).toBeVisible({ timeout: 30_000 });
  await branchLink.click();
  await expect(
    page.locator("header").getByText(SEED.branchName, { exact: true })
  ).toBeVisible({ timeout: 30_000 });
}

/**
 * A GitHub thread on the unified pane (ISS-11213) keeps its provider author,
 * each comment's kind and resolved state, the reply's stale marker and own
 * link (ISS-14517), links out to its pull request's discussion, and takes no
 * write here.
 */
async function expectProviderThread(
  comments: Locator,
  pullRequestNumber: number
): Promise<void> {
  const card = comments.locator(`[data-thread-id="gh-${pullRequestNumber}"]`);
  await expect(card).toBeVisible();
  await expect(
    card.getByText(PROVIDER_AUTHOR_NAME, { exact: true })
  ).toBeVisible();
  await expect(
    card.getByText(
      `${providerKindLabel(BranchPrCommentKind.Review)} · ${PROVIDER_COMMENT_UNRESOLVED_LABEL}`,
      { exact: true }
    )
  ).toBeVisible();
  if (pullRequestNumber === ACTIVE_PR) {
    await expect(
      card.getByText(PROVIDER_REPLY_AUTHOR_NAME, { exact: true })
    ).toBeVisible();
    await expect(
      card.getByText(
        `${providerKindLabel(BranchPrCommentKind.ReviewReply)} · ${PROVIDER_COMMENT_UNRESOLVED_LABEL}`,
        { exact: true }
      )
    ).toBeVisible();
    await expect(
      card.getByText(PROVIDER_COMMENT_STALE_LABEL, { exact: true })
    ).toHaveCount(1);
    const replyLink = card.getByRole("link", {
      name: providerCommentLinkLabel(
        BranchPrCommentKind.ReviewReply,
        PROVIDER_REPLY_AUTHOR_NAME
      ),
    });
    await expect(replyLink).toHaveAttribute(
      "href",
      providerDiscussionLink(pullRequestNumber, 2)
    );
    await replyLink.focus();
    await expect(replyLink).toBeFocused();
  }
  const link = card
    .locator(`a[href="${providerDiscussionLink(pullRequestNumber)}"]`)
    .first();
  await expect(link).toBeVisible();
  await link.focus();
  await expect(link).toBeFocused();
  await expect(
    card.getByRole("button", { name: PROVIDER_MUTATION_ACTION })
  ).toHaveCount(0);
  await expect(comments.locator(PROVIDER_THREAD)).toHaveCount(1);
}

async function expectBranchIdentityAndForbiddenChrome(
  page: Page
): Promise<void> {
  const heading = page.getByRole("heading", {
    level: 1,
    name: SEED.branchName,
  });
  await expect(heading).toHaveCount(1);
  await expect(heading).toHaveClass(SCREEN_READER_ONLY_CLASS);
  await expect(page.locator("h1:not(.sr-only)")).toHaveCount(0);
  await expect(page.getByRole("button", { name: REFRESH_NAME })).toHaveCount(0);
  await expect(page.getByText("Refresh", { exact: true })).toHaveCount(0);

  await page
    .getByRole("tab", {
      exact: true,
      name: ARTIFACT_DETAIL_TAB_LABELS[ArtifactDetailTab.Details],
    })
    .click();
  await expect(page.getByText("Reviewer", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Lanes", { exact: true })).toHaveCount(0);
  await page
    .getByRole("tab", {
      exact: true,
      name: ARTIFACT_DETAIL_TAB_LABELS[ArtifactDetailTab.Artifact],
    })
    .click();
}

async function expectMetricAndLocalEvidence(
  page: Page,
  pullRequestNumber: number
): Promise<void> {
  await expect(
    page.getByText("Linked artifacts", { exact: true })
  ).toBeVisible();
  await expect(page.getByText("FEA-4473", { exact: true })).toBeVisible();
  await expect(
    page.getByText(
      "The linked artifact list includes only the relationships we could verify.",
      { exact: true }
    )
  ).toBeVisible();
  await expect(
    page.getByText("Checks & review", { exact: true })
  ).toBeVisible();
  await expect(page.getByText("Checks", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Unavailable", { exact: true }).first()
  ).toBeVisible();
  await expect(
    page.getByText(
      `File evidence is unavailable for pull request #${pullRequestNumber}.`,
      { exact: true }
    )
  ).toBeVisible({ timeout: 30_000 });
}

async function expectUnavailableLocalComments(page: Page): Promise<void> {
  const commentsToggle = page.getByRole("button", {
    name: COMMENTS_RAIL_TOGGLE,
  });
  await expect(commentsToggle).toHaveAccessibleName("Hide comments rail");
  await expect(commentsToggle).toHaveAttribute("aria-expanded", "true");
  const commentsPane = page.getByRole("complementary", {
    name: COMMENTS_PANE_TITLE,
  });
  await expect(commentsPane).toBeVisible();
  await expect(
    commentsPane.getByRole("alert").filter({
      hasText: BRANCH_COMMENTS_READ_FAILED,
    })
  ).toBeVisible({ timeout: 30_000 });
  await expect(
    commentsPane.getByText(TRACE_COMMENT_SELECTION_GUIDANCE)
  ).toHaveCount(0);
  await expect(commentsPane.getByRole("textbox")).toHaveCount(0);
  await commentsToggle.click();
  await expect(commentsToggle).toHaveAccessibleName("Show comments rail");
  await expect(commentsPane).toHaveCount(0);
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const maxScrollWidth = Math.max(
            document.documentElement.scrollWidth,
            document.body.scrollWidth
          );
          return maxScrollWidth - document.documentElement.clientWidth;
        }),
      { message: "Branch Details should fit the minimum Desktop width" }
    )
    .toBeLessThanOrEqual(1);
}

async function expectAuthenticatedPrDescription(page: Page): Promise<void> {
  const region = page.getByRole("region", {
    name: `Branch and pull request #${ACTIVE_PR} evidence`,
  });
  const description = region.locator(".bq-ctx-prbody");
  await expect(
    description.getByRole("heading", { level: 5, name: ACTIVE_DESCRIPTION })
  ).toBeVisible();
  await expect(description.getByText(PR_BODY_AUTOMATION_MARKER)).toHaveCount(0);
  expect(await description.innerHTML()).not.toContain(
    PR_BODY_AUTOMATION_MARKER
  );
  await expect(description.getByRole("table")).toBeVisible();
  await expect(description).toHaveClass(CLAMPED_CLASS_PATTERN);
  const toggle = region.getByRole("button", {
    name: "Show full description",
  });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(description).not.toHaveClass(CLAMPED_CLASS_PATTERN);
  await region.getByRole("button", { name: "Show less" }).click();
  await expect(description).toHaveClass(CLAMPED_CLASS_PATTERN);
}

async function expectNoTurnDurationRow(page: Page): Promise<void> {
  await expect(page.getByText(TURN_DURATION_ROW)).toHaveCount(0);
  await expect(
    page.getByText(SEEDED_TURN_DURATION_MS, { exact: true })
  ).toHaveCount(0);
}

const COMMENTS_RAIL_TOGGLE = /^(Show|Hide) comments rail$/;
