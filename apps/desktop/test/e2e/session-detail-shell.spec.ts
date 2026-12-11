import { expect, type Page, test } from "@playwright/test";
import {
  LOC_METRIC_DEFINITION,
  LocMetricDefinitionId,
} from "@repo/api/src/types/loc-metric-definitions.ts";
import { DetailsFieldId } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-model.ts";
import { DETAILS_TAB_FIELD_GROUPS_SELECTOR } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-model.ts";
import { expectDerivedRowLockWording } from "../../../../e2e/helpers/details-read-only-lock";
import { MIN_WINDOW_WIDTH } from "../../src/shared/window-defaults.js";
import { gotoHash, seedDesktopFeatureFlags } from "./helpers/desktop-app";
import {
  cleanupSeededSessionsDirs,
  makeSeededSessionsDirs,
  withSeededSessionsProfile,
} from "./helpers/seeded-sessions-list";

const sessionId = "iss-10796-session-shell";
const sessionName = "ISS-10796 session shell";
const COMMENTS_TOGGLE = /^(Show|Hide) comments rail$/;
const SIDEBAR_TOGGLE = /^(Expand|Collapse) sidebar$/;

const SESSION_FIELD_LABELS = `${DETAILS_TAB_FIELD_GROUPS_SELECTOR} [role="group"] > :first-child`;

const ISS_12197_SESSION_DETAILS_ORDER = [
  "Name",
  "Slug",
  "Owner",
  "Collaborators",
  "Status",
  "Priority",
  "Due date",
  "Created at",
  "Created by",
  "Updated at",
  "Project",
  "Tags",
  "Session ID",
  "Autonomy",
  "Harness",
  "Model",
  "Repository",
  "Other repositories",
  "Sync",
  "Started at",
  "Last active at",
  "Duration",
  "Input tokens",
  "Output tokens",
  "Cache read tokens",
  "Cache write tokens",
  "Estimated cost",
  LOC_METRIC_DEFINITION[LocMetricDefinitionId.SessionDetailMergedLoc]
    .canonicalLabel,
  "Branches",
  "Turns",
  "Number of subagents",
  "Number of tool calls",
  "Steers",
  "Number of errors",
];

test("Session shared shell preserves the existing canvas through desktop tab navigation", async () => {
  test.setTimeout(240_000);
  const dirs = makeSeededSessionsDirs("iss-10796");
  try {
    await withSeededSessionsProfile(
      dirs,
      {
        beforeRelaunch: (userDataDir) => {
          seedDesktopFeatureFlags(userDataDir, {});
        },
        sessions: [
          {
            sessionId,
            name: sessionName,
            at: new Date().toISOString(),
            createdAt: new Date().toISOString(),
          },
        ],
      },
      async (page) => {
        await gotoHash(page, `/sessions/${sessionId}?tab=details`);
        const detailsTab = page.getByRole("tab", {
          name: "Details",
          exact: true,
        });
        await expect(detailsTab).toHaveAttribute("aria-selected", "true");
        const details = page.getByRole("tabpanel", {
          name: "Details",
          exact: true,
        });
        const labels = details.locator(SESSION_FIELD_LABELS);
        await expect(labels.first()).toHaveText("Name");
        await expect(
          details.getByText("Session ID", { exact: true })
        ).toBeVisible();
        await expect(
          page.getByRole("button", { name: COMMENTS_TOGGLE })
        ).toHaveCount(0);
        const drawn = await labels.allTextContents();
        const positions = drawn.map((label) =>
          ISS_12197_SESSION_DETAILS_ORDER.indexOf(label)
        );
        expect(positions).not.toContain(-1);
        expect(positions).toEqual([...positions].sort((a, b) => a - b));
        expect(new Set(positions).size).toBe(positions.length);
        expect(drawn).toEqual(
          expect.arrayContaining([
            "Name",
            "Owner",
            "Status",
            "Sync",
            "Created at",
          ])
        );
        for (const absent of [
          "Due date",
          "Created by",
          "Owning project",
          "Lines changed",
          "Project",
        ]) {
          expect(drawn).not.toContain(absent);
        }
        await expectDerivedRowLockWording(details, DetailsFieldId.SessionId);
        await expect(
          page
            .getByRole("tablist", { name: "Artifact detail sections" })
            .getByRole("tab")
        ).toHaveText(["Session", "Details", "Activity"]);
        await page.getByRole("tab", { name: "Session", exact: true }).click();
        const heading = page.getByRole("heading", {
          name: sessionName,
          exact: true,
        });
        await expect(heading).toBeVisible();
        await expect(
          page.getByRole("button", { name: COMMENTS_TOGGLE })
        ).toHaveCount(1);
        await expectSidebarIconMatchesCommentsIcon(page);
        const canvas = await heading.elementHandle();
        await detailsTab.click();
        await page.getByRole("tab", { name: "Activity", exact: true }).click();
        await expect(
          page
            .getByRole("tabpanel", { name: "Activity", exact: true })
            .getByText("No activity yet", { exact: true })
        ).toBeVisible();
        await page.goBack();
        await expect(detailsTab).toHaveAttribute("aria-selected", "true");
        await page.goBack();
        await expect(heading).toBeVisible();
        expect(await canvas?.evaluate((node) => node.isConnected)).toBe(true);
        await expect(
          page.getByRole("tab", { name: "Artifact", exact: true })
        ).toHaveCount(0);
        await page.setViewportSize({ width: MIN_WINDOW_WIDTH, height: 800 });
        await detailsTab.click();
        await expect(detailsTab).toBeFocused();
        await detailsTab.press("ArrowRight");
        await expect(
          page.getByRole("tab", { name: "Activity", exact: true })
        ).toBeFocused();
      }
    );
  } finally {
    cleanupSeededSessionsDirs(dirs);
  }
});

async function expectSidebarIconMatchesCommentsIcon(page: Page): Promise<void> {
  const [sidebarIcon, commentsIcon] = await Promise.all([
    page
      .getByRole("button", { name: SIDEBAR_TOGGLE })
      .locator("svg")
      .boundingBox(),
    page
      .getByRole("button", { name: COMMENTS_TOGGLE })
      .locator("svg")
      .boundingBox(),
  ]);
  expect(sidebarIcon).not.toBeNull();
  expect(commentsIcon).not.toBeNull();
  expect({ height: sidebarIcon?.height, width: sidebarIcon?.width }).toEqual({
    height: commentsIcon?.height,
    width: commentsIcon?.width,
  });
}
