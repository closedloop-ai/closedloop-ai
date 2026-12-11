import { expect, test } from "@playwright/test";
import { LIST_TOOLBAR_FILTER_LABEL } from "@repo/app/shared/components/list-toolbar-copy.ts";
import {
  closeFilterPanel,
  openFilterFieldMenu,
} from "../../../../e2e/helpers/table-toolbar-popover.ts";
import {
  ARTIFACT_STATUS_DETAIL,
  DISPLAYED_ARTIFACT_STATUS,
} from "../../../../packages/api/src/types/artifact-status.ts";
import {
  ARTIFACT_STATUS_DETAIL_LABELS,
  ARTIFACT_STATUS_DISPLAY_LABELS,
} from "../../../../packages/api/src/types/artifact-status-display.ts";
import { SESSION_STATUS } from "../../../../packages/api/src/types/session-status.ts";
import { SESSION_STATUS_LABELS } from "../../../../packages/api/src/types/session-status-display.ts";
import {
  DATE_RANGE_LABELS,
  DateRange,
} from "../../../../packages/app/shared/lib/format-utils.ts";
import { hashQuery } from "./helpers/hash-router-query";
import type { SessionListSeed } from "./helpers/seed-branches-db";
import {
  cleanupSeededSessionsDirs,
  makeSeededSessionsDirs,
} from "./helpers/seeded-sessions-list";
import {
  expectGridTableV2Mounted,
  SEEDED_SESSIONS_V2_MOUNT_TIMEOUT_MS,
  withSeededSessionsV2List,
} from "./helpers/seeded-sessions-v2-list";

/**
 * The local keys below stay literals because their canonical homes reach a React component
 * runtime (`packages/design-system/components/ui/*.tsx`) or pull an
 * extension-less `@repo/api/src/types/…` subpath in, either of which aborts the
 * WHOLE desktop-e2e suite at load with no failing test name to point at it. That
 * is not a blanket rule about `@repo/*` — an EXTENSION-QUALIFIED subpath resolves
 * fine and sibling specs use them (`apps/desktop/test/AGENTS.md`).
 *
 * `CLEAR_FILTERS_SELECTOR` — the X beside `FilterPopover`'s trigger. The X
 *   renders only while a facet is applied, and is addressed
 *   by ATTRIBUTE rather than accessible name: `SessionsEmptyState` can render a
 *   recovery button reading the same two words, and only the toolbar control
 *   carries the `aria-label`.
 * `STATUS_FACET` / `FAILED_OPTION` — the `status` group of
 *   `sessionFilterFacetGroups` and `SESSION_STATUS_LABELS.error`.
 * `FAILED_CHIP_REMOVE` — `FilterChip`'s remove control, named from the chip
 *   label `hostFacetLabel` builds.
 */
const CLEAR_FILTERS_SELECTOR = 'button[aria-label="Clear filters"]';
const STATUS_FACET = "Status";
const FAILED_OPTION = "Failed";
const FAILED_CHIP_REMOVE = "Remove Status: Failed filter";
const ALL_TIME = DATE_RANGE_LABELS[DateRange.AllTime];

const CLEAR_ALL_BUTTON = "Clear all";

const STATUS_PARAM = "status";

const INACTIVE_ROW_NAME = "ISS-8198 filters inactive alpha";
const FAILED_ROW_NAME = "ISS-8198 filters failed beta";
const OLD_ALL_TIME_ROW_NAME = "ISS-10816 old all-time inactive gamma";
const DAY_MS = 24 * 60 * 60 * 1000;
const OLD_ALL_TIME_AT = new Date(Date.now() - 30 * DAY_MS).toISOString();

const SEEDED_SESSIONS: SessionListSeed[] = [
  {
    name: INACTIVE_ROW_NAME,
    sessionId: "iss-8198-filters-inactive",
    status: "inactive",
  },
  {
    name: FAILED_ROW_NAME,
    sessionId: "iss-8198-filters-failed",
    status: "error",
  },
  {
    at: OLD_ALL_TIME_AT,
    lastActivityAt: OLD_ALL_TIME_AT,
    name: OLD_ALL_TIME_ROW_NAME,
    sessionId: "iss-10816-old-all-time-inactive",
    status: "inactive",
    updatedAt: OLD_ALL_TIME_AT,
  },
];

test.describe("Desktop Sessions v2 filters (ISS-8198 T-1.3)", () => {
  test("applies a Status facet, then clears it with each clear control", async () => {
    test.setTimeout(300_000);

    const dirs = makeSeededSessionsDirs("desktop-v2-filters");
    try {
      await withSeededSessionsV2List(
        dirs,
        {
          dateRangePreset: null,
          featureFlags: {},
          readyRowName: INACTIVE_ROW_NAME,
          sessions: SEEDED_SESSIONS,
        },
        async (page, panel) => {
          await expectGridTableV2Mounted(panel);

          const inactiveRow = panel.getByRole("link", {
            exact: true,
            name: INACTIVE_ROW_NAME,
          });
          const failedRow = panel.getByRole("link", {
            exact: true,
            name: FAILED_ROW_NAME,
          });
          const oldAllTimeRow = panel.getByRole("link", {
            exact: true,
            name: OLD_ALL_TIME_ROW_NAME,
          });
          const failedChipRemove = panel.getByRole("button", {
            exact: true,
            name: FAILED_CHIP_REMOVE,
          });
          const clearAll = panel.getByRole("button", {
            exact: true,
            name: CLEAR_ALL_BUTTON,
          });

          await expect(failedRow).toBeVisible({
            timeout: SEEDED_SESSIONS_V2_MOUNT_TIMEOUT_MS,
          });
          await expect(oldAllTimeRow).toHaveCount(0);
          const completedStatus = panel.getByLabel(
            `${ARTIFACT_STATUS_DISPLAY_LABELS[DISPLAYED_ARTIFACT_STATUS.Done]}, ${ARTIFACT_STATUS_DETAIL_LABELS[ARTIFACT_STATUS_DETAIL.SessionCompleted]}`,
            { exact: true }
          );
          await expect(completedStatus).toBeVisible();
          await expect(completedStatus).toHaveText(
            `${ARTIFACT_STATUS_DISPLAY_LABELS[DISPLAYED_ARTIFACT_STATUS.Done]} · ${ARTIFACT_STATUS_DETAIL_LABELS[ARTIFACT_STATUS_DETAIL.SessionCompleted]}`
          );
          await expect(
            panel.getByText(SESSION_STATUS_LABELS[SESSION_STATUS.INACTIVE], {
              exact: true,
            })
          ).toHaveCount(0);

          await expect(
            panel.getByRole("button", { exact: true, name: CLEAR_ALL_BUTTON })
          ).toHaveCount(0);

          // The panel, its Add filter menu and the field submenus are portalled
          // to the document, not the nav panel, so they are addressed page-wide.
          const fields = await openFilterFieldMenu(
            page,
            LIST_TOOLBAR_FILTER_LABEL
          );
          await fields
            .getByRole("menuitem", { exact: true, name: STATUS_FACET })
            .click();
          await page
            .getByRole("menuitem", { exact: true, name: FAILED_OPTION })
            .click();
          // The facet rows `preventDefault` their own select so the menus stay
          // open; close them and the panel so they cannot answer a chip or row
          // query with their own controls.
          await closeFilterPanel(page, LIST_TOOLBAR_FILTER_LABEL);

          await expect(failedChipRemove).toBeVisible();

          await expect(clearAll).toBeVisible();

          await expect(inactiveRow).toHaveCount(0);
          await expect(failedRow).toBeVisible();
          await expect
            .poll(() => hashQuery(page.url()).get(STATUS_PARAM))
            .not.toBeNull();

          await panel
            .getByRole("radio", { exact: true, name: ALL_TIME })
            .click();
          await expect(
            panel.getByRole("radio", { exact: true, name: ALL_TIME })
          ).toBeChecked();
          await failedChipRemove.click();
          await expect
            .poll(() => hashQuery(page.url()).get(STATUS_PARAM))
            .toBeNull();
          await expect(
            panel.getByRole("radio", { exact: true, name: ALL_TIME })
          ).toBeChecked();
          await expect(failedRow).toBeVisible();
          await expect(inactiveRow).toBeVisible();
          await expect(oldAllTimeRow).toBeVisible();

          await page.reload();
          await expectGridTableV2Mounted(panel);
          await expect(
            panel.getByRole("radio", { exact: true, name: ALL_TIME })
          ).toBeChecked();
          await expect(oldAllTimeRow).toBeVisible({
            timeout: SEEDED_SESSIONS_V2_MOUNT_TIMEOUT_MS,
          });

          const reapplyFields = await openFilterFieldMenu(
            page,
            LIST_TOOLBAR_FILTER_LABEL
          );
          await reapplyFields
            .getByRole("menuitem", { exact: true, name: STATUS_FACET })
            .click();
          await page
            .getByRole("menuitem", { exact: true, name: FAILED_OPTION })
            .click();
          await closeFilterPanel(page, LIST_TOOLBAR_FILTER_LABEL);

          await panel.locator(CLEAR_FILTERS_SELECTOR).click();

          await expect
            .poll(() => hashQuery(page.url()).get(STATUS_PARAM))
            .toBeNull();
          await expect(failedChipRemove).toHaveCount(0);

          await expect(failedRow).toBeVisible({
            timeout: SEEDED_SESSIONS_V2_MOUNT_TIMEOUT_MS,
          });
          await expect(inactiveRow).toBeVisible();

          const clearAllFields = await openFilterFieldMenu(
            page,
            LIST_TOOLBAR_FILTER_LABEL
          );
          await clearAllFields
            .getByRole("menuitem", { exact: true, name: STATUS_FACET })
            .click();
          await page
            .getByRole("menuitem", { exact: true, name: FAILED_OPTION })
            .click();
          await closeFilterPanel(page, LIST_TOOLBAR_FILTER_LABEL);

          await expect(clearAll).toBeVisible();
          await clearAll.click();

          await expect
            .poll(() => hashQuery(page.url()).get(STATUS_PARAM))
            .toBeNull();

          await expect(clearAll).toHaveCount(0);
          await expect(inactiveRow).toBeVisible();
        }
      );
    } finally {
      cleanupSeededSessionsDirs(dirs);
    }
  });
});
