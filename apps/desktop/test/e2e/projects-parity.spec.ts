import { METRIC_CARD_NO_DATA_LABEL } from "@closedloop-ai/design-system/components/ui/primitives/metric-card.tsx";
import { TABLE_FILTER_DEFAULT_LABELS } from "@closedloop-ai/design-system/components/ui/table-filters.ts";
import { PRIORITY_LABELS } from "@closedloop-ai/design-system/lib/priority-order.ts";
import { expect, type Page, test } from "@playwright/test";
import { ARTIFACT_STATUS_ROOT } from "@repo/api/src/types/artifact-status.ts";
import { ARTIFACT_STATUS_DISPLAY_LABELS } from "@repo/api/src/types/artifact-status-display.ts";
import { DOCUMENT_STATUS_MAPPING } from "@repo/api/src/types/artifact-status-mapping.ts";
import { Priority } from "@repo/api/src/types/common.ts";
import { DocumentStatus, IssueStatus } from "@repo/api/src/types/document.ts";
import {
  ProjectArtifactPlacementGroupField,
  ProjectArtifactPlacementKind,
  ProjectArtifactPlacementPosition,
  ProjectArtifactPlacementSource,
} from "@repo/api/src/types/project-artifact-placement.ts";
import { ARTIFACT_PLACEMENT_UNDO_LABEL } from "@repo/app/projects/lib/artifact-placement-copy.ts";
import { ARCHIVED_PROJECTS_HEADING } from "@repo/app/projects/lib/project-archived-copy.ts";
import { ARTIFACT_STATUS_INLINE_COLUMN_WIDTH_PX } from "@repo/app/shared/components/artifact-status/artifact-status-layout.ts";
import { ARTIFACT_BOARD_LABEL } from "@repo/app/shared/components/generic-artifact-surface/artifact-board/artifact-board-model.ts";
import { LIST_TOOLBAR_FILTER_LABEL } from "@repo/app/shared/components/list-toolbar-copy.ts";
import { ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags.ts";
import {
  MANUAL_REORDER_HANDLE_NAME_PATTERN,
  manualReorderHandleLabel,
} from "@repo/app/shared/lib/manual-reorder-handle-label.ts";
import { groupedLeadInset } from "../../../../e2e/helpers/grouped-lead-inset";
import { expectProjectDetailUpdatedDateAndStatusResize } from "../../../../e2e/helpers/project-detail-column-controls";
import {
  closeFilterPanel,
  openFilterFieldMenu,
  openFilterPanel,
  quickFilterChips,
} from "../../../../e2e/helpers/table-toolbar-popover";
import {
  INERT_EDGE_OFFSET_PX,
  recordNextDragOrigin,
  settledPressPoint,
} from "../../../../packages/app/shared/__tests__/grid-pointer-e2e.ts";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import { createAuthenticatedDesktopSessionRecord } from "./helpers/branch-details-authenticated-cloud";
import { drainedCloudReadReadiness } from "./helpers/desktop-app";
import {
  mapInactiveLinuxCiWindow,
  selectInactiveLinuxCiMapping,
} from "./helpers/inactive-linux-ci-window";
import {
  child,
  childId,
  crossProjectRootId,
  crossProjectRootName,
  firstNeighborId,
  otherId,
  projectCloudRoutes,
  projectId,
  projectPath,
  projectsPath,
  RECENTLY_UPDATED_ROW_COUNT,
  root,
  rootId,
  secondNeighborId,
} from "./helpers/projects-parity-cloud";
import {
  cleanupSeededSessionsDirs,
  makeSeededSessionsDirs,
} from "./helpers/seeded-sessions-list";
import {
  seedCloudSessionDetailProfile,
  startAuthenticatedSessionDetailCloudServer,
} from "./helpers/session-detail-authenticated-cloud";

const UPDATED_THIS_WEEK_CARD_PATTERN = new RegExp(
  `Updated this week\\D*${RECENTLY_UPDATED_ROW_COUNT}(?!\\d)`
);

test("AC-005 Projects keeps mixed populated hierarchy and the grouped board through authenticated Electron IPC", async () => {
  test.setTimeout(180_000);
  const fixture = projectCloudRoutes();
  const server = await startAuthenticatedSessionDetailCloudServer({
    extraRoutes: fixture.route,
  });
  const dirs = makeSeededSessionsDirs("projects-parity");
  try {
    const { app, page, cleanup } = await launchAuthenticatedDesktopApp({
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      cloudReadReadiness: drainedCloudReadReadiness(),
      beforeLaunch: (profile) =>
        seedCloudSessionDetailProfile(profile, server.origin, {
          labsNav: true,
          [ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY]: true,
        }),
      userDataDir: dirs.userDataDir,
      harnessHomesRoot: dirs.harnessHomesRoot,
      env: {
        CLAUDE_HOME: dirs.claudeHome,
        CLOSEDLOOP_API_KEY: "",
        CODEX_HOME: dirs.codexHome,
        CL_AUTH_API_ORIGIN: server.origin,
        SYMPHONY_API_KEY: "",
      },
    });
    const rendererErrors: string[] = [];
    page.on("pageerror", (error) => rendererErrors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") {
        rendererErrors.push(message.text());
      }
    });
    try {
      await mapInactiveLinuxCiWindow(
        app,
        page,
        selectInactiveLinuxCiMapping(
          { platform: process.platform, env: process.env },
          true
        )
      );
      const inviteDismiss = page.getByRole("button", { name: "Maybe later" });
      if (await inviteDismiss.isVisible()) {
        await inviteDismiss.click();
      }
      await page.evaluate((href) => {
        globalThis.location.hash = href;
      }, `${projectPath}?group=none&metrics=project-completion%2Cartifact-count%2Cmetric-five`);
      for (const title of [
        "Delivery plan",
        "Implement project surface",
        "Wire production data",
      ]) {
        const row = page.getByRole("row", { name: new RegExp(title) });
        await expect(row).toBeVisible({ timeout: 30_000 });
        const expand = row.getByRole("button", { name: "Expand row" });
        if (await expand.isVisible()) {
          await expand.click();
        }
      }
      const updatedThisWeekCard = page
        .getByText("Updated this week", { exact: true })
        .locator("xpath=ancestor::*[contains(@class,'shrink-0')][1]");
      await expect(updatedThisWeekCard).toBeVisible();
      await expect(updatedThisWeekCard).not.toContainText(
        METRIC_CARD_NO_DATA_LABEL
      );
      await expect(updatedThisWeekCard).toContainText(
        UPDATED_THIS_WEEK_CARD_PATTERN
      );
      const leafTitle = page.getByText("Verify both shells", { exact: true });
      await expect(leafTitle).toBeVisible();
      await expect(
        page.getByRole("link", { name: "ISS-3 Verify both shells" })
      ).toBeVisible();
      const handles = page.getByRole("button", {
        name: MANUAL_REORDER_HANDLE_NAME_PATTERN,
      });
      await expect(handles).toHaveCount(5);
      await handles.last().focus();
      await page.keyboard.press("Control+ArrowUp");
      await expect.poll(() => fixture.placementRequests()).toHaveLength(1);
      expect(fixture.placementRequests()[0]).toMatchObject({
        kind: ProjectArtifactPlacementKind.Place,
        sourceArtifactIds: [otherId],
        destinationProjectId: projectId,
        position: ProjectArtifactPlacementPosition.Before,
        targetArtifactId: rootId,
        expectedProjectVersions: { [projectId]: "version-1" },
        source: ProjectArtifactPlacementSource.Keyboard,
      });
      await expect
        .poll(() =>
          handles.evaluateAll((elements) =>
            elements.map(
              (element) => element.closest('[role="row"]')?.textContent ?? ""
            )
          )
        )
        .toEqual([
          expect.stringContaining("Independent issue"),
          expect.stringContaining("Delivery plan"),
          expect.stringContaining("Implement project surface"),
          expect.stringContaining("Wire production data"),
          expect.stringContaining("Verify both shells"),
        ]);
      await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
      expect(fixture.treeReads()).toBeGreaterThan(1);
      await page.getByRole("button", { name: "Collapse row" }).first().click();
      await expect(
        page.getByRole("link", { name: "ISS-3 Verify both shells" })
      ).toHaveCount(0);
      await expectFilterRevealedCollapseHolds(page);
      await page.getByRole("radio", { name: "Board view" }).first().click();
      await expect(
        page.getByText("Delivery plan", { exact: true })
      ).toBeVisible();
      await expect(
        page.getByText("Independent issue", { exact: true })
      ).toBeVisible();
      const cards = page.locator("[data-artifact-board-card]");
      await expect(cards).toHaveCount(2);
      await expect(
        cards.filter({ hasText: "Implement project surface" })
      ).toHaveCount(0);
      await expect(
        cards.filter({ hasText: "Wire production data" })
      ).toHaveCount(0);
      await expect(cards.filter({ hasText: "Verify both shells" })).toHaveCount(
        0
      );
      await expect(
        page.getByRole("group", { name: ARTIFACT_BOARD_LABEL })
      ).toBeVisible();
      await expect(page.locator("[data-artifact-board-lane]")).toHaveCount(
        Object.values(ARTIFACT_STATUS_ROOT).length
      );
      await expect(page.locator("[data-artifact-board-card]")).toHaveCount(2);
      await expect(
        page.locator(
          `[data-artifact-board-lane="${DOCUMENT_STATUS_MAPPING[DocumentStatus.Draft].root}"] [data-artifact-board-card="${rootId}"]`
        )
      ).toBeVisible();
      expect(fixture.boardReads()).toBeGreaterThan(0);
      expect(fixture.unauthorizedCount()).toBe(0);
    } finally {
      await test.info().attach("renderer-errors", {
        body: JSON.stringify(rendererErrors),
        contentType: "application/json",
      });
      await test.info().attach("unauthorized-routes", {
        body: JSON.stringify(fixture.unauthorizedRoutes()),
        contentType: "application/json",
      });
      await cleanup();
    }
  } finally {
    await server.close();
    cleanupSeededSessionsDirs(dirs);
  }
});

test("AC-1 Desktop Project Detail keeps an external-parent child as a List and Board root", async () => {
  test.setTimeout(180_000);
  const fixture = projectCloudRoutes({ externalParentRoot: true });
  const server = await startAuthenticatedSessionDetailCloudServer({
    extraRoutes: fixture.route,
  });
  const dirs = makeSeededSessionsDirs("projects-external-parent-root");
  try {
    const { page, cleanup } = await launchAuthenticatedDesktopApp({
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      cloudReadReadiness: drainedCloudReadReadiness(),
      beforeLaunch: (profile) =>
        seedCloudSessionDetailProfile(profile, server.origin, {
          labsNav: true,
        }),
      userDataDir: dirs.userDataDir,
      harnessHomesRoot: dirs.harnessHomesRoot,
      env: {
        CLAUDE_HOME: dirs.claudeHome,
        CLOSEDLOOP_API_KEY: "",
        CODEX_HOME: dirs.codexHome,
        CL_AUTH_API_ORIGIN: server.origin,
        SYMPHONY_API_KEY: "",
      },
    });
    try {
      await page.evaluate((href) => {
        globalThis.location.hash = href;
      }, `${projectPath}?group=none`);
      await expect(
        page.getByRole("row", { name: new RegExp(crossProjectRootName) })
      ).toBeVisible();
      expect(fixture.treeReads()).toBeGreaterThan(0);

      await page.getByRole("radio", { name: "Board view" }).first().click();
      await expect(
        page.getByRole("group", { name: ARTIFACT_BOARD_LABEL })
      ).toBeVisible();
      await expect(
        page.locator(`[data-artifact-board-card="${crossProjectRootId}"]`)
      ).toBeVisible();
      expect(fixture.boardReads()).toBeGreaterThan(0);
      expect(fixture.unauthorizedCount()).toBe(0);
    } finally {
      await cleanup();
    }
  } finally {
    await server.close();
    cleanupSeededSessionsDirs(dirs);
  }
});

test("ISS-12908 Desktop Board groups shared roots and toast Undo restores the raw lane and position", async () => {
  test.setTimeout(180_000);
  const fixture = projectCloudRoutes({ statusParity: true });
  const server = await startAuthenticatedSessionDetailCloudServer({
    extraRoutes: fixture.route,
  });
  const dirs = makeSeededSessionsDirs("projects-shared-status-parity");
  try {
    const { page, cleanup } = await launchAuthenticatedDesktopApp({
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      cloudReadReadiness: drainedCloudReadReadiness(),
      beforeLaunch: (profile) =>
        seedCloudSessionDetailProfile(profile, server.origin, {
          labsNav: true,
        }),
      userDataDir: dirs.userDataDir,
      harnessHomesRoot: dirs.harnessHomesRoot,
      env: {
        CLAUDE_HOME: dirs.claudeHome,
        CLOSEDLOOP_API_KEY: "",
        CODEX_HOME: dirs.codexHome,
        CL_AUTH_API_ORIGIN: server.origin,
        SYMPHONY_API_KEY: "",
      },
    });
    try {
      await page.evaluate((href) => {
        globalThis.location.hash = href;
      }, `${projectPath}?group=status`);
      await page.getByRole("radio", { name: "Board view" }).first().click();
      await expect(
        page.getByRole("group", { name: ARTIFACT_BOARD_LABEL })
      ).toBeVisible();
      const lanes = page.locator("[data-artifact-board-lane]");
      await expect(lanes).toHaveCount(5);
      expect(
        await lanes.evaluateAll((elements) =>
          elements.map((element) =>
            element.getAttribute("data-artifact-board-lane")
          )
        )
      ).toEqual(Object.values(ARTIFACT_STATUS_ROOT));
      const todoCards = page.locator(
        `[data-artifact-board-lane="${ARTIFACT_STATUS_ROOT.Todo}"] [data-artifact-board-card]`
      );
      await expect(todoCards).toHaveCount(3);
      const originalOrder = [otherId, firstNeighborId, secondNeighborId];
      expect(await todoCards.evaluateAll(boardCardIds)).toEqual(originalOrder);
      await expect(
        page.locator(
          `[data-artifact-board-card="${otherId}"] [data-artifact-board-field="status"]`
        )
      ).toHaveCount(0);

      await page
        .getByRole("button", { name: "Actions for Independent issue" })
        .click();
      await page
        .getByRole("menuitem", {
          name: `Move to ${ARTIFACT_STATUS_DISPLAY_LABELS[ARTIFACT_STATUS_ROOT.InReview]}`,
        })
        .click();
      await expect.poll(() => fixture.placementRequests()).toHaveLength(1);
      expect(fixture.placementRequests()[0]).toMatchObject({
        lanePatch: {
          field: ProjectArtifactPlacementGroupField.Status,
          value: IssueStatus.InReview,
        },
        sourceArtifactIds: [otherId],
      });
      await expect(
        page.locator(
          `[data-artifact-board-lane="${ARTIFACT_STATUS_ROOT.InReview}"] [data-artifact-board-card="${otherId}"]`
        )
      ).toBeVisible();
      const undo = page.getByRole("button", {
        name: ARTIFACT_PLACEMENT_UNDO_LABEL,
      });
      await expect(undo).toHaveCount(1);
      await undo.click();
      await expect.poll(() => fixture.undoRequests()).toHaveLength(1);
      await expect(todoCards).toHaveCount(3);
      expect(await todoCards.evaluateAll(boardCardIds)).toEqual(originalOrder);
      expect(fixture.boardReads()).toBeGreaterThan(2);
      expect(fixture.unauthorizedCount()).toBe(0);
    } finally {
      await cleanup();
    }
  } finally {
    await server.close();
    cleanupSeededSessionsDirs(dirs);
  }
});

test("ISS-13043 Desktop drags a root within its Status group through manual placement", async () => {
  test.setTimeout(180_000);
  const fixture = projectCloudRoutes({ groupedRoots: true });
  const server = await startAuthenticatedSessionDetailCloudServer({
    extraRoutes: fixture.route,
  });
  const dirs = makeSeededSessionsDirs("projects-grouped-drag");
  try {
    const { app, page, cleanup } = await launchAuthenticatedDesktopApp({
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      cloudReadReadiness: drainedCloudReadReadiness(),
      beforeLaunch: (profile) =>
        // ISS-14811: the grid path production runs (released to 100%).
        seedCloudSessionDetailProfile(profile, server.origin, {
          labsNav: true,
        }),
      userDataDir: dirs.userDataDir,
      harnessHomesRoot: dirs.harnessHomesRoot,
      env: {
        CLAUDE_HOME: dirs.claudeHome,
        CLOSEDLOOP_API_KEY: "",
        CODEX_HOME: dirs.codexHome,
        CL_AUTH_API_ORIGIN: server.origin,
        SYMPHONY_API_KEY: "",
      },
    });
    try {
      await mapInactiveLinuxCiWindow(
        app,
        page,
        selectInactiveLinuxCiMapping(
          { platform: process.platform, env: process.env },
          true
        )
      );
      const inviteDismiss = page.getByRole("button", { name: "Maybe later" });
      if (await inviteDismiss.isVisible()) {
        await inviteDismiss.click();
      }
      await page.evaluate((href) => {
        globalThis.location.hash = href;
      }, `${projectPath}?group=status`);
      const sourceRow = page.locator(
        `[data-grid-row-id="${secondNeighborId}"]`
      );
      const targetRow = page.locator(`[data-grid-row-id="${firstNeighborId}"]`);
      await expect(sourceRow).toBeVisible({ timeout: 30_000 });
      await expect(
        page.locator("[data-grid-group-header]").first()
      ).toBeVisible();
      const targetBounds = await targetRow.boundingBox();
      if (!targetBounds) {
        throw new Error("Expected the grouped drop target to be visible");
      }

      await expect(sourceRow.getByRole("checkbox")).toHaveCount(0);
      const handleBounds = await sourceRow
        .getByRole("button", { name: MANUAL_REORDER_HANDLE_NAME_PATTERN })
        .boundingBox();
      const starBounds = await sourceRow
        .getByRole("button", { name: FAVORITE_BUTTON_NAME })
        .boundingBox();
      expect(handleBounds?.x ?? Number.POSITIVE_INFINITY).toBeLessThan(
        starBounds?.x ?? Number.NEGATIVE_INFINITY
      );
      const leadInset = await groupedLeadInset(sourceRow);
      expect(leadInset.actual).toBeCloseTo(leadInset.expected, 0);

      const sourceHandle = sourceRow.getByRole("button", {
        name: MANUAL_REORDER_HANDLE_NAME_PATTERN,
      });
      // ISS-14811: the list scrolled to its end before the drag began, while
      // `hover()` was the only pointer action in flight, which slid the group
      // header under the sticky column header. A pointer move to a settled
      // point inside the row hovers it and cannot scroll.
      const hoverPoint = await settledPressPoint(
        sourceRow,
        INERT_EDGE_OFFSET_PX
      );
      await page.mouse.move(hoverPoint.x, hoverPoint.y);
      const probeStart = await sourceHandle.boundingBox();
      const groupHeader = page.locator("[data-grid-group-header]").first();
      const headerBounds = await groupHeader.boundingBox();
      if (!(probeStart && headerBounds)) {
        throw new Error("Expected the drag handle and a group header");
      }
      const probeX = probeStart.x + probeStart.width / 2;
      const probeStartY = probeStart.y + probeStart.height / 2;
      await recordNextDragOrigin(page);
      await page.mouse.move(probeX, probeStartY);
      await page.mouse.down();
      await page.mouse.move(probeX + DRAG_START_NUDGE_PX, probeStartY, {
        steps: 4,
      });
      await expect(page.locator("body")).toHaveAttribute(
        "data-e2e-drag-origin-row-id",
        secondNeighborId
      );
      const dropTarget = await settledPressPoint(
        targetRow,
        probeX - targetBounds.x
      );
      await page.mouse.move(probeX, dropTarget.y, { steps: 8 });
      await expect(targetRow).toHaveAttribute("data-row-drop");
      const headerY = (
        await settledPressPoint(groupHeader, probeX - headerBounds.x)
      ).y;
      await page.mouse.move(probeX, headerY, { steps: 8 });
      await expect
        .poll(() => dragChipGripDistance(page, { x: probeX, y: headerY }))
        .toBeLessThan(DRAG_CHIP_POINTER_TOLERANCE_PX);
      await expect(page.locator("[data-row-drop]")).toHaveCount(0);
      await expect(page.locator("[data-group-drop]")).toHaveCount(1);
      const chipLeftAtHeader = await dragChipLeft(page);
      await page.mouse.move(probeX + DRAG_CHIP_SIDEWAYS_PX, headerY, {
        steps: 8,
      });
      await expect
        .poll(async () =>
          Math.abs(
            (await dragChipLeft(page)) -
              chipLeftAtHeader -
              DRAG_CHIP_SIDEWAYS_PX
          )
        )
        .toBeLessThan(DRAG_CHIP_POINTER_TOLERANCE_PX);
      await page.mouse.move(probeX, probeStartY, { steps: 8 });
      await page.mouse.up();

      await sourceHandle.dragTo(targetRow, {
        targetPosition: { x: Math.max(1, targetBounds.width / 2), y: 1 },
      });

      await expect.poll(() => fixture.placementRequests()).toHaveLength(1);
      expect(fixture.placementRequests()[0]).toMatchObject({
        kind: ProjectArtifactPlacementKind.Place,
        sourceArtifactIds: [secondNeighborId],
        destinationProjectId: projectId,
        position: ProjectArtifactPlacementPosition.Before,
        targetArtifactId: firstNeighborId,
        source: ProjectArtifactPlacementSource.Pointer,
      });

      const emptyGroupHeader = page.locator("[data-grid-group-header]").filter({
        hasText: ARTIFACT_STATUS_DISPLAY_LABELS[ARTIFACT_STATUS_ROOT.InReview],
      });
      await emptyGroupHeader.scrollIntoViewIfNeeded();
      await sourceHandle.dragTo(emptyGroupHeader);
      await expect.poll(() => fixture.placementRequests()).toHaveLength(2);
      expect(fixture.placementRequests()[1]).toMatchObject({
        kind: ProjectArtifactPlacementKind.Place,
        sourceArtifactIds: [secondNeighborId],
        position: ProjectArtifactPlacementPosition.Root,
        rootUpdates: { status: IssueStatus.InReview },
        source: ProjectArtifactPlacementSource.Pointer,
      });

      await page.getByRole("button", { name: `Expand ${root.slug}` }).click();
      const nestedHandle = page.getByRole("button", {
        name: manualReorderHandleLabel(child.slug),
      });
      await expect(nestedHandle).toBeVisible();
      const doneHeader = page.locator("[data-grid-group-header]").filter({
        hasText: ARTIFACT_STATUS_DISPLAY_LABELS[ARTIFACT_STATUS_ROOT.Done],
      });
      await doneHeader.scrollIntoViewIfNeeded();
      await nestedHandle.dragTo(doneHeader);
      await expect.poll(() => fixture.placementRequests()).toHaveLength(3);
      expect(fixture.placementRequests()[2]).toMatchObject({
        kind: ProjectArtifactPlacementKind.Place,
        sourceArtifactIds: [childId],
        position: ProjectArtifactPlacementPosition.Root,
        rootUpdates: { status: IssueStatus.Done },
        source: ProjectArtifactPlacementSource.Pointer,
      });
      expect(fixture.unauthorizedCount()).toBe(0);
    } finally {
      await cleanup();
    }
  } finally {
    await server.close();
    cleanupSeededSessionsDirs(dirs);
  }
});

test("ISS-13096 Desktop Project Detail starts with Hide completed items, leads its filter menu with the quick filters and fits Status; archived Projects matches legacy", async () => {
  test.setTimeout(180_000);
  const fixture = projectCloudRoutes({
    completedIssue: true,
    rootUpdatedAt: "2026-09-30T12:00:00Z",
  });
  const server = await startAuthenticatedSessionDetailCloudServer({
    extraRoutes: fixture.route,
  });
  const dirs = makeSeededSessionsDirs("projects-quick-filters");
  try {
    const { page, cleanup } = await launchAuthenticatedDesktopApp({
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      cloudReadReadiness: drainedCloudReadReadiness(),
      beforeLaunch: (profile) =>
        seedCloudSessionDetailProfile(profile, server.origin, {
          labsNav: true,
        }),
      userDataDir: dirs.userDataDir,
      harnessHomesRoot: dirs.harnessHomesRoot,
      env: {
        CLAUDE_HOME: dirs.claudeHome,
        CLOSEDLOOP_API_KEY: "",
        CODEX_HOME: dirs.codexHome,
        CL_AUTH_API_ORIGIN: server.origin,
        SYMPHONY_API_KEY: "",
        TZ: "UTC",
      },
    });
    try {
      const inviteDismiss = page.getByRole("button", { name: "Maybe later" });
      if (await inviteDismiss.isVisible()) {
        await inviteDismiss.click();
      }
      await page.evaluate((href) => {
        globalThis.location.hash = href;
      }, `${projectPath}?group=none`);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.clock.setFixedTime(new Date("2026-12-04T12:00:00Z"));
      const completedRow = page.getByRole("row", {
        name: COMPLETED_ISSUE_ROW_NAME,
      });
      const openRow = page.getByRole("row", { name: OPEN_ROOT_ROW_NAME });
      const hideCompletedChip = page.getByRole("button", {
        name: `Remove ${TABLE_FILTER_DEFAULT_LABELS.hideCompletedItems} filter`,
      });

      await expect(openRow).toBeVisible({ timeout: 30_000 });
      await expect(hideCompletedChip).toBeVisible();
      await expect(
        page.getByRole("button", {
          exact: true,
          name: TABLE_FILTER_DEFAULT_LABELS.addFilter,
        })
      ).toBeVisible();
      await expect(
        page.getByRole("button", {
          exact: true,
          name: TABLE_FILTER_DEFAULT_LABELS.clearAll,
        })
      ).toBeVisible();
      await expect(completedRow).toHaveCount(0);

      const items = quickFilterChips(
        await openFilterPanel(page, LIST_TOOLBAR_FILTER_LABEL)
      );
      await expect(items.nth(0)).toContainText(
        TABLE_FILTER_DEFAULT_LABELS.assignToMe
      );
      await expect(items.nth(1)).toContainText(
        TABLE_FILTER_DEFAULT_LABELS.hideCompletedItems
      );
      await expect(items.nth(2)).toContainText(
        TABLE_FILTER_DEFAULT_LABELS.favoritesOnly
      );
      await items.nth(1).click();
      await closeFilterPanel(page, LIST_TOOLBAR_FILTER_LABEL);
      await expect(completedRow).toBeVisible();
      await expect(hideCompletedChip).toHaveCount(0);

      const statusHeader = page.locator(
        '[role="columnheader"][data-column-id="status"]'
      );
      const statusWidth = await statusHeader.evaluate(
        (element) => element.getBoundingClientRect().width
      );
      expect(statusWidth).toBeLessThan(ARTIFACT_STATUS_INLINE_COLUMN_WIDTH_PX);
      const clipped = await page
        .locator('[role="gridcell"][data-column-id="status"]')
        .evaluateAll((cells) =>
          cells.filter((cell) => {
            const content = cell.firstElementChild;
            return content ? content.scrollWidth > cell.clientWidth : false;
          })
        );
      expect(clipped).toHaveLength(0);

      await expectProjectDetailUpdatedDateAndStatusResize(
        page,
        openRow,
        statusWidth
      );

      await page.evaluate((href) => {
        globalThis.location.hash = href;
      }, projectsPath);
      await expect(
        page.getByRole("button", { exact: true, name: ADD_PROJECT })
      ).toBeVisible({ timeout: 30_000 });
      await expect(
        page.locator('[role="gridcell"][data-column-id="status"]')
      ).toHaveText([PROJECT_IN_PROGRESS_LABEL]);
      await page
        .getByRole("button", { exact: true, name: "Options" })
        .first()
        .click();
      await expect(
        page.getByRole("menuitem", { exact: true, name: STATUS_COLUMN_LABEL })
      ).toBeVisible();
      await page.keyboard.press("Escape");
      await page.evaluate((href) => {
        globalThis.location.hash = href;
      }, `${projectsPath}/archived`);
      await expect(
        page.getByRole("heading", { level: 1, name: ARCHIVED_PROJECTS_HEADING })
      ).toBeVisible({ timeout: 30_000 });
      await expect(
        page.getByRole("button", { exact: true, name: ADD_PROJECT })
      ).toHaveCount(0);
      expect(fixture.unauthorizedCount()).toBe(0);
    } finally {
      await cleanup();
    }
  } finally {
    await server.close();
    cleanupSeededSessionsDirs(dirs);
  }
});

function boardCardIds(elements: Element[]) {
  return elements.map((element) =>
    element.getAttribute("data-artifact-board-card")
  );
}

const todoLabel = ARTIFACT_STATUS_DISPLAY_LABELS[ARTIFACT_STATUS_ROOT.Todo];
const doneLabel = ARTIFACT_STATUS_DISPLAY_LABELS[ARTIFACT_STATUS_ROOT.Done];

test("ISS-13982 Desktop Projects keeps an applied filter across a renderer reload", async () => {
  test.setTimeout(180_000);
  const fixture = projectCloudRoutes();
  const server = await startAuthenticatedSessionDetailCloudServer({
    extraRoutes: fixture.route,
  });
  const dirs = makeSeededSessionsDirs("projects-filter-reload");
  try {
    const { app, page, cleanup } = await launchAuthenticatedDesktopApp({
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      cloudReadReadiness: drainedCloudReadReadiness(),
      beforeLaunch: (profile) =>
        seedCloudSessionDetailProfile(profile, server.origin, {
          labsNav: true,
        }),
      userDataDir: dirs.userDataDir,
      harnessHomesRoot: dirs.harnessHomesRoot,
      env: {
        CLAUDE_HOME: dirs.claudeHome,
        CLOSEDLOOP_API_KEY: "",
        CODEX_HOME: dirs.codexHome,
        CL_AUTH_API_ORIGIN: server.origin,
        SYMPHONY_API_KEY: "",
      },
    });
    try {
      const inviteDismiss = page.getByRole("button", { name: "Maybe later" });
      if (await inviteDismiss.isVisible()) {
        await inviteDismiss.click();
      }
      await page.evaluate((href) => {
        globalThis.location.hash = href;
      }, projectsPath);
      const projectRow = page.getByRole("row", { name: PROJECT_ROW_NAME });
      const highChip = page.getByText(
        `Priority: ${PRIORITY_LABELS[Priority.High]}`,
        { exact: true }
      );
      await expect(projectRow).toBeVisible({ timeout: 30_000 });

      const fields = await openFilterFieldMenu(page, LIST_TOOLBAR_FILTER_LABEL);
      await fields.getByRole("menuitem", { name: "Priority" }).click();
      await page
        .getByRole("menu")
        .last()
        .getByRole("menuitem", { name: PRIORITY_LABELS[Priority.High] })
        .click();
      await closeFilterPanel(page, LIST_TOOLBAR_FILTER_LABEL);
      await expect(highChip).toBeVisible();
      await expect(projectRow).toHaveCount(0);

      await Promise.all([
        page.waitForEvent("framenavigated"),
        app.evaluate(({ BrowserWindow }) => {
          BrowserWindow.getAllWindows()[0]?.webContents.reload();
        }),
      ]);
      await page.waitForLoadState("domcontentloaded");

      await expect(highChip).toBeVisible({ timeout: 30_000 });
      await expect(projectRow).toHaveCount(0);
      expect(fixture.unauthorizedCount()).toBe(0);
    } finally {
      await cleanup();
    }
  } finally {
    await server.close();
    cleanupSeededSessionsDirs(dirs);
  }
});

async function expectFilterRevealedCollapseHolds(page: Page) {
  const leafLink = page.getByRole("link", { name: "ISS-3 Verify both shells" });
  const parentRow = page.locator(`[data-grid-row-id="${rootId}"]`);
  await pickStatusFilterValue(page, todoLabel);
  await expect(leafLink).toBeVisible();
  await parentRow.getByRole("button", { name: "Collapse row" }).click();
  await expect(
    parentRow.getByRole("button", { name: "Expand row" })
  ).toBeVisible();
  await expect(leafLink).toHaveCount(0);
  await pickStatusFilterValue(page, doneLabel);
  await expect(leafLink).toBeVisible();
  await page
    .getByRole("button", {
      name: `Remove Status: ${todoLabel}, ${doneLabel} filter`,
    })
    .click();
  await expect(
    parentRow.getByRole("button", { name: "Expand row" })
  ).toBeVisible();
  await expect(leafLink).toHaveCount(0);
}

async function pickStatusFilterValue(page: Page, label: string) {
  const fields = await openFilterFieldMenu(page, LIST_TOOLBAR_FILTER_LABEL);
  await fields.getByRole("menuitem", { name: "Status" }).click();
  await page
    .getByRole("menu")
    .last()
    .getByRole("menuitem", { name: new RegExp(`^${label}\\b`) })
    .click();
  await closeFilterPanel(page, LIST_TOOLBAR_FILTER_LABEL);
}
const COMPLETED_ISSUE_ROW_NAME = /Independent issue/;
const OPEN_ROOT_ROW_NAME = /Delivery plan/;
const ADD_PROJECT = "Add Project";
const PROJECT_ROW_NAME = /Sprint/;
const PROJECT_IN_PROGRESS_LABEL = "In Progress";
const STATUS_COLUMN_LABEL = "Status";

const DRAG_CHIP_POINTER_TOLERANCE_PX = 3;
const DRAG_CHIP_SIDEWAYS_PX = 200;
/** Past Chromium's drag threshold, so the press becomes a native drag. */
const DRAG_START_NUDGE_PX = 8;

function dragChipLeft(page: Page) {
  return page.evaluate(
    () =>
      document
        .querySelector("[data-drag-preview-chip]")
        ?.getBoundingClientRect().left ?? Number.NaN
  );
}

function dragChipGripDistance(page: Page, pointer: { x: number; y: number }) {
  return page.evaluate((point) => {
    const grip = document
      .querySelector("[data-drag-preview-chip] svg")
      ?.getBoundingClientRect();
    return grip
      ? Math.max(
          Math.abs(grip.left + grip.width / 2 - point.x),
          Math.abs(grip.top + grip.height / 2 - point.y)
        )
      : Number.MAX_SAFE_INTEGER;
  }, pointer);
}

const FAVORITE_BUTTON_NAME = / to favorites$/;
