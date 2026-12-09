import { expect, test } from "@playwright/test";
import { TOTAL_TOKENS_METRIC_CARD_LABEL } from "@repo/app/agents/components/sessions/sessions-summary-card-labels.ts";
import type { SessionListSeed } from "./helpers/seed-branches-db";
import {
  cleanupSeededSessionsDirs,
  makeSeededSessionsDirs,
} from "./helpers/seeded-sessions-list";
import {
  columnHeaderById,
  SEEDED_SESSIONS_V2_MOUNT_TIMEOUT_MS,
  withSeededSessionsV2List,
} from "./helpers/seeded-sessions-v2-list";

const METRIC_BAND_TEST_ID = "grid-table-metric-band";
const OPTIONS_BUTTON = "Options";
const SUMMARY_CARDS_SECTION = "Summary cards";
const COLUMNS_SECTION = "Show / hide columns";
const RESET_VIEW_ITEM = "Reset view";

const TOGGLED_COLUMN_ID = "harness";
const TOGGLED_COLUMN_LABEL = "Harness";
const CONTROL_COLUMN_ID = "status";

const SEEDED_SESSIONS: SessionListSeed[] = [
  {
    name: "ISS-8198 toolbar options",
    sessionId: "iss-8198-toolbar-options-1",
    status: "inactive",
  },
];
const READY_ROW_NAME = "ISS-8198 toolbar options";

test.describe("Desktop Sessions v2 Options menu (ISS-8198 T-1.1)", () => {
  test("hides a summary card and a column from the Options menu, and Reset view brings both back", async () => {
    test.setTimeout(300_000);

    const dirs = makeSeededSessionsDirs("desktop-v2-toolbar-options");
    try {
      await withSeededSessionsV2List(
        dirs,
        {
          featureFlags: {},
          readyRowName: READY_ROW_NAME,
          sessions: SEEDED_SESSIONS,
        },
        async (page, panel) => {
          const summaryCard = panel
            .getByTestId(METRIC_BAND_TEST_ID)
            .locator('[data-slot="card"]')
            .filter({ hasText: TOTAL_TOKENS_METRIC_CARD_LABEL });
          const toggledColumn = columnHeaderById(panel, TOGGLED_COLUMN_ID);
          const controlColumn = columnHeaderById(panel, CONTROL_COLUMN_ID);

          await expect(summaryCard).toBeVisible({
            timeout: SEEDED_SESSIONS_V2_MOUNT_TIMEOUT_MS,
          });
          await expect(toggledColumn.first()).toBeVisible();
          await expect(controlColumn.first()).toBeVisible();

          await panel
            .getByRole("button", { exact: true, name: OPTIONS_BUTTON })
            .click();
          const menu = page.getByRole("menu");
          await expect(
            menu.getByText(SUMMARY_CARDS_SECTION, { exact: true })
          ).toBeVisible();
          await expect(
            menu.getByText(COLUMNS_SECTION, { exact: true })
          ).toBeVisible();

          await menu
            .getByRole("menuitem", {
              exact: true,
              name: TOTAL_TOKENS_METRIC_CARD_LABEL,
            })
            .click();
          await expect(summaryCard).toHaveCount(0);

          await menu
            .getByRole("menuitem", { exact: true, name: TOGGLED_COLUMN_LABEL })
            .click();
          await expect(toggledColumn).toHaveCount(0);
          await expect(controlColumn.first()).toBeVisible();

          await menu
            .getByRole("menuitem", { exact: true, name: RESET_VIEW_ITEM })
            .click();

          await expect(summaryCard).toBeVisible();
          await expect(toggledColumn.first()).toBeVisible();
        }
      );
    } finally {
      cleanupSeededSessionsDirs(dirs);
    }
  });
});
