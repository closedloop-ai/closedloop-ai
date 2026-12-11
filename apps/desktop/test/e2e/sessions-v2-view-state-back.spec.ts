import { expect, type Locator, test } from "@playwright/test";
import { LIST_TOOLBAR_FILTER_LABEL } from "@repo/app/shared/components/list-toolbar-copy.ts";
import { groupSectionHeader } from "../../../../e2e/helpers/group-sections.ts";
import {
  closeFilterPanel,
  openFilterFieldMenu,
} from "../../../../e2e/helpers/table-toolbar-popover.ts";
import { ARTIFACT_STATUS_DETAIL } from "../../../../packages/api/src/types/artifact-status.ts";
import { ARTIFACT_STATUS_DETAIL_LABELS } from "../../../../packages/api/src/types/artifact-status-display.ts";
import {
  breadcrumbParentLink,
  openDetailFromList,
} from "./helpers/desktop-app";
import {
  mapInactiveLinuxCiWindow,
  selectInactiveLinuxCiMapping,
} from "./helpers/inactive-linux-ci-window";
import type { SessionListSeed } from "./helpers/seed-branches-db";
import {
  cleanupSeededSessionsDirs,
  makeSeededSessionsDirs,
} from "./helpers/seeded-sessions-list";
import {
  columnHeaderById,
  expectGridTableV2Mounted,
  SEEDED_SESSIONS_V2_MOUNT_TIMEOUT_MS,
  withSeededSessionsV2List,
} from "./helpers/seeded-sessions-v2-list";

/**
 * Menu labels stay local because their canonical homes are React component
 * modules that this E2E loader cannot import safely.
 *
 * `OPTIONS_BUTTON` / `GROUP_BUTTON` — two of the toolbar menus; Filters is
 *   reached through the shared `openFilterFieldMenu` helper.
 * `PRIMARY_GROUPING_FIELD` — `TableGroupMenu`'s primary field select.
 * `INACTIVE_BAND` — the universal-artifact-status word for a stored `inactive`
 *   session, which is both the group band's label and the facet option's.
 * `INACTIVE_CHIP_REMOVE` — `FilterChip`'s remove control over the label
 *   `hostFacetLabel` builds for this facet.
 * `SESSIONS_BREADCRUMB` — the Topbar breadcrumb's parent segment.
 */
const OPTIONS_BUTTON = "Options";
const GROUP_BUTTON = "Group";
const PRIMARY_GROUPING_FIELD = "Primary grouping field";
const STATUS_FACET = "Status";
const STATUS_GROUP_OPTION = "Status";
const INACTIVE_BAND =
  ARTIFACT_STATUS_DETAIL_LABELS[ARTIFACT_STATUS_DETAIL.SessionCompleted];
const INACTIVE_CHIP_REMOVE = `Remove Status: ${INACTIVE_BAND} filter`;
const SESSIONS_BREADCRUMB = "Sessions";

const HIDDEN_COLUMN_ID = "harness";
const HIDDEN_COLUMN_LABEL = "Harness";
const CONTROL_COLUMN_ID = "owner";

const INACTIVE_ROW_COUNT = 26;
const FAILED_ROW_COUNT = 4;
const MINUTE_MS = 60_000;

const REORDERABLE_HEADER =
  '[role="columnheader"][data-column-id][draggable="true"]';
const COLUMN_OPTIONS_NAME = / column options$/;
const RESIZE_HANDLE_NAME = /^Resize Repository column/;

function inactiveRowName(index: number): string {
  return `ISS-8198 back inactive ${String(index + 1).padStart(2, "0")}`;
}

const FIRST_ROW_NAME = inactiveRowName(0);

const SEEDED_SESSIONS: SessionListSeed[] = Array.from(
  { length: INACTIVE_ROW_COUNT + FAILED_ROW_COUNT },
  (_unused, index) => {
    const at = new Date(Date.now() - (index + 1) * MINUTE_MS).toISOString();
    const isInactive = index < INACTIVE_ROW_COUNT;
    return {
      at,
      lastActivityAt: at,
      name: isInactive
        ? inactiveRowName(index)
        : `ISS-8198 back failed ${String(index - INACTIVE_ROW_COUNT + 1).padStart(2, "0")}`,
      sessionId: `iss-8198-back-${String(index + 1).padStart(2, "0")}`,
      status: isInactive ? "inactive" : "error",
    };
  }
);

test.describe("Desktop Sessions v2 detail-back view state (ISS-8198 T-1.5)", () => {
  test("restores the facet, the grouping and the hidden column after a detail visit", async () => {
    test.setTimeout(300_000);

    const dirs = makeSeededSessionsDirs("desktop-v2-view-state-back");
    try {
      await withSeededSessionsV2List(
        dirs,
        {
          featureFlags: {},
          readyRowName: FIRST_ROW_NAME,
          sessions: SEEDED_SESSIONS,
        },
        async (page, panel, app) => {
          await mapInactiveLinuxCiWindow(
            app,
            page,
            selectInactiveLinuxCiMapping(
              { platform: process.platform, env: process.env },
              true
            )
          );

          const hiddenColumn = columnHeaderById(panel, HIDDEN_COLUMN_ID);
          const controlColumn = columnHeaderById(panel, CONTROL_COLUMN_ID);
          const chipRemove = panel.getByRole("button", {
            exact: true,
            name: INACTIVE_CHIP_REMOVE,
          });

          const inactiveBand = groupSectionHeader(panel, INACTIVE_BAND);
          const drilledRow = panel.getByRole("link", {
            exact: true,
            name: FIRST_ROW_NAME,
          });

          await expect(hiddenColumn.first()).toBeVisible({
            timeout: SEEDED_SESSIONS_V2_MOUNT_TIMEOUT_MS,
          });
          await expect(controlColumn.first()).toBeVisible();
          await expect(chipRemove).toHaveCount(0);
          await expect(inactiveBand).toHaveCount(0);

          await panel
            .getByRole("button", { exact: true, name: OPTIONS_BUTTON })
            .click();
          await page
            .getByRole("menu")
            .getByRole("menuitem", { exact: true, name: HIDDEN_COLUMN_LABEL })
            .click();
          await page.keyboard.press("Escape");
          await expect(hiddenColumn).toHaveCount(0);

          const fields = await openFilterFieldMenu(
            page,
            LIST_TOOLBAR_FILTER_LABEL
          );
          await fields
            .getByRole("menuitem", { exact: true, name: STATUS_FACET })
            .click();
          await page
            .getByRole("menuitem", { exact: true, name: INACTIVE_BAND })
            .click();
          await closeFilterPanel(page, LIST_TOOLBAR_FILTER_LABEL);
          await expect(chipRemove).toBeVisible();

          await panel
            .getByRole("button", { exact: true, name: GROUP_BUTTON })
            .click();
          await page
            .getByRole("combobox", { name: PRIMARY_GROUPING_FIELD })
            .click();
          await page
            .getByRole("option", { exact: true, name: STATUS_GROUP_OPTION })
            .click();
          await page.keyboard.press("Escape");
          await expect(inactiveBand).toBeVisible();
          await expect(drilledRow).toBeVisible();

          const headers = panel.locator(REORDERABLE_HEADER);
          const beforeOrder = await headerIds(headers);
          expect(beforeOrder.indexOf("owner")).toBeGreaterThanOrEqual(0);
          expect(beforeOrder.indexOf("repo")).toBeGreaterThan(
            beforeOrder.indexOf("owner")
          );
          const ownerHeader = columnHeaderById(panel, "owner");
          const repoHeader = columnHeaderById(panel, "repo");
          const repoLabel = repoHeader.locator('[data-slot="tooltip-trigger"]');
          await expect(repoLabel).toHaveCount(1);
          await repoLabel.dragTo(ownerHeader);
          const afterPointer = [...beforeOrder];
          afterPointer.splice(afterPointer.indexOf("repo"), 1);
          afterPointer.splice(afterPointer.indexOf("owner"), 0, "repo");
          await expect.poll(() => headerIds(headers)).toEqual(afterPointer);

          const ownerOptions = ownerHeader.getByRole("button", {
            name: COLUMN_OPTIONS_NAME,
          });
          await ownerOptions.focus();
          await ownerOptions.press("Enter");
          await page
            .getByRole("menuitem", { exact: true, name: "Move column" })
            .press("ArrowRight");
          await page
            .getByRole("menuitem", { exact: true, name: "Move to end" })
            .press("Enter");
          const editedOrder = [
            ...afterPointer.filter((id) => id !== "owner"),
            "owner",
          ];
          await expect.poll(() => headerIds(headers)).toEqual(editedOrder);
          await expect(ownerOptions).toBeFocused();

          const resizeHandle = repoHeader.getByRole("button", {
            name: RESIZE_HANDLE_NAME,
          });
          const originalWidth = await headerWidth(repoHeader);
          const initialName = await resizeHandle.getAttribute("aria-label");
          if (!initialName) {
            throw new Error("Repository resize handle has no accessible name");
          }
          await resizeHandle.focus();
          await resizeHandle.press("ArrowRight");
          await expect
            .poll(() => headerWidth(repoHeader))
            .toBeGreaterThan(originalWidth);
          await expect(resizeHandle).toBeFocused();
          await expect(resizeHandle).not.toHaveAttribute(
            "aria-label",
            initialName
          );
          const firstRightName = await resizeHandle.getAttribute("aria-label");
          if (!firstRightName) {
            throw new Error("Resized Repository has no width announcement");
          }
          const firstRightWidth = await headerWidth(repoHeader);
          await resizeHandle.press("ArrowRight");
          await expect
            .poll(() => headerWidth(repoHeader))
            .toBeGreaterThan(firstRightWidth);
          await expect(resizeHandle).toBeFocused();
          await expect(resizeHandle).not.toHaveAttribute(
            "aria-label",
            firstRightName
          );
          const secondRightWidth = await headerWidth(repoHeader);
          await resizeHandle.press("ArrowLeft");
          await expect
            .poll(() => headerWidth(repoHeader))
            .toBeLessThan(secondRightWidth);
          await expect(resizeHandle).toBeFocused();
          await expect(resizeHandle).toHaveAttribute(
            "aria-label",
            firstRightName
          );
          const keyboardWidth = await headerWidth(repoHeader);
          const scrollBand = panel.getByTestId("grid-table-scroll-band");

          await scrollBand.evaluate((element) => {
            element.scrollLeft = 0;
          });
          await expect
            .poll(() => scrollBand.evaluate((element) => element.scrollLeft))
            .toBe(0);
          const handleBox = await resizeHandle.boundingBox();
          if (!handleBox) {
            throw new Error("Repo resize handle has no measurable bounds");
          }
          const x = handleBox.x + handleBox.width / 2;
          const y = handleBox.y + handleBox.height / 2;
          await page.mouse.move(x, y);
          await page.mouse.down();
          await page.mouse.move(x + 32, y, { steps: 5 });
          await page.mouse.up();
          await expect
            .poll(() => headerWidth(repoHeader))
            .toBeGreaterThan(keyboardWidth);
          const editedWidth = await headerWidth(repoHeader);

          await scrollBand.evaluate((element) => {
            element.scrollLeft = 0;
          });
          await expect
            .poll(() => scrollBand.evaluate((element) => element.scrollLeft))
            .toBe(0);
          const pageIdentity = drilledRow;
          const restingIdentity = await leftEdge(pageIdentity);
          const restingNeighbor = await leftEdge(repoHeader);
          await scrollBand.evaluate((element) => {
            element.scrollLeft = Math.min(
              400,
              element.scrollWidth - element.clientWidth
            );
          });
          await expect
            .poll(() => scrollBand.evaluate((element) => element.scrollLeft))
            .toBeGreaterThan(80);
          expect(
            restingNeighbor - (await leftEdge(repoHeader))
          ).toBeGreaterThan(80);
          expect(
            Math.abs((await leftEdge(pageIdentity)) - restingIdentity)
          ).toBeLessThan(2);
          await scrollBand.evaluate((element) => {
            element.scrollLeft = 0;
          });
          await expect
            .poll(() => scrollBand.evaluate((element) => element.scrollLeft))
            .toBe(0);

          await openDetailFromList(page, drilledRow, SESSIONS_BREADCRUMB);
          await breadcrumbParentLink(page, SESSIONS_BREADCRUMB).click();
          await expect(panel).toBeVisible({
            timeout: SEEDED_SESSIONS_V2_MOUNT_TIMEOUT_MS,
          });

          await expectGridTableV2Mounted(panel);

          await expect(chipRemove).toBeVisible({
            timeout: SEEDED_SESSIONS_V2_MOUNT_TIMEOUT_MS,
          });
          await expect(inactiveBand).toBeVisible();
          await expect(hiddenColumn).toHaveCount(0);

          await expect(controlColumn.first()).toBeVisible();
          await expect(drilledRow).toBeVisible();
          await expect(repoHeader).toBeVisible();
          await expect(ownerHeader).toBeVisible();
          await expect.poll(() => headerIds(headers)).toEqual(editedOrder);
          await expect
            .poll(async () =>
              Math.abs((await headerWidth(repoHeader)) - editedWidth)
            )
            .toBeLessThanOrEqual(1);
        }
      );
    } finally {
      cleanupSeededSessionsDirs(dirs);
    }
  });
});

function headerIds(headers: Locator): Promise<string[]> {
  return headers.evaluateAll((cells) =>
    cells.map((cell) => (cell as HTMLElement).dataset.columnId ?? "")
  );
}

async function headerWidth(header: Locator): Promise<number> {
  const box = await header.boundingBox();
  if (!box) {
    throw new Error("The column header has no measurable bounds");
  }
  return box.width;
}

async function leftEdge(locator: Locator): Promise<number> {
  const box = await locator.boundingBox();
  if (!box) {
    throw new Error("The grid cell has no bounding box");
  }
  return box.x;
}
