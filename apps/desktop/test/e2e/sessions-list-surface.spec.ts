import { expect, type Locator, type Page, test } from "@playwright/test";
import { expectFixtureInsideDefaultDateWindow } from "./helpers/date-window-fixture-guard";
import { sortColumnByOptionsMenu } from "./helpers/grid-column-sort";
import type { SessionListSeed } from "./helpers/seed-branches-db";
import {
  cleanupSeededSessionsDirs,
  makeSeededSessionsDirs,
  withSeededSessionsList,
} from "./helpers/seeded-sessions-list";

const SORTED_HEADER_SELECTOR =
  '[role="columnheader"][aria-sort="ascending"], [role="columnheader"][aria-sort="descending"]';

type SortedDirection = "ascending" | "descending";

const COST_COLUMN_HEADER_LABEL = "Total estimated cost";

const SESSION_ONE = "surface session one";
const SESSION_TWO = "surface session two";

const SEEDED_ROW_NAME_PATTERN = /^surface session (one|two)$/;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const SEED_ANCHOR_MS = Date.now() - DAY_MS;

const SESSION_ONE_STARTED_AT = seedInstant(0);
const SESSION_ONE_ACTIVITY_AT = seedInstant(1);
const SESSION_TWO_STARTED_AT = seedInstant(2);
const SESSION_TWO_ACTIVITY_AT = seedInstant(3);

const SEEDED: SessionListSeed[] = [
  {
    at: SESSION_ONE_STARTED_AT,
    endedAt: SESSION_ONE_ACTIVITY_AT,
    estimatedCost: 4.25,
    lastActivityAt: SESSION_ONE_ACTIVITY_AT,
    name: SESSION_ONE,
    sessionId: "iss-5579-surface-1",
    status: "completed",
  },
  {
    at: SESSION_TWO_STARTED_AT,
    endedAt: SESSION_TWO_ACTIVITY_AT,
    estimatedCost: 19.5,
    lastActivityAt: SESSION_TWO_ACTIVITY_AT,
    name: SESSION_TWO,
    sessionId: "iss-5579-surface-2",
    status: "completed",
  },
];

const DEFAULT_ROW_ORDER = [SESSION_TWO, SESSION_ONE];

const COST_ROW_ORDER: Record<SortedDirection, string[]> = {
  ascending: [SESSION_ONE, SESSION_TWO],
  descending: [SESSION_TWO, SESSION_ONE],
};

test.describe("Desktop Sessions list column surface (ISS-5579)", () => {
  test("clicking a sortable header reorders the rows by that column", async () => {
    test.setTimeout(180_000);
    expectSeedInsideDefaultWindow();
    const dirs = makeSeededSessionsDirs("iss5579-sort");
    try {
      await withSeededSessionsList(dirs, SEEDED, async (page) => {
        const costHeader = page
          .locator('[role="columnheader"][data-column-id="cost"]')
          .locator("visible=true");
        await expect(costHeader).toHaveAttribute("aria-sort", "none", {
          timeout: 30_000,
        });
        const rowNames = seededRowNames(page);
        await expect(rowNames).toHaveText(DEFAULT_ROW_ORDER, {
          timeout: 30_000,
        });
        await page
          .getByRole("button", { name: "Options", exact: true })
          .click();
        await page
          .getByRole("menuitem", { name: "Comments", exact: true })
          .click();
        await page.keyboard.press("Escape");
        for (const name of DEFAULT_ROW_ORDER) {
          const row = page
            .getByRole("link", { name, exact: true })
            .locator("xpath=ancestor::*[@role='row'][1]");
          await expect(
            row.locator('[data-column-id="comments"]')
          ).toContainText("comments unavailable");
        }

        await sortColumnByOptionsMenu(
          page,
          page,
          COST_COLUMN_HEADER_LABEL,
          "descending"
        );
        await expect(costHeader).toHaveAttribute("aria-sort", "descending");
        await expect(rowNames).toHaveText(COST_ROW_ORDER.descending, {
          timeout: 30_000,
        });

        await sortColumnByOptionsMenu(
          page,
          page,
          COST_COLUMN_HEADER_LABEL,
          "ascending"
        );
        await expect(costHeader).toHaveAttribute("aria-sort", "ascending");
        await expect(rowNames).toHaveText(COST_ROW_ORDER.ascending, {
          timeout: 30_000,
        });

        const sorted = page
          .locator(SORTED_HEADER_SELECTOR)
          .locator("visible=true");
        await expect(sorted).toHaveCount(1);
      });
    } finally {
      cleanupSeededSessionsDirs(dirs);
    }
  });
});

function seededRowNames(page: Page): Locator {
  return page
    .getByRole("row")
    .getByRole("link", { name: SEEDED_ROW_NAME_PATTERN })
    .locator("visible=true");
}

function seedInstant(hoursAfterAnchor: number): string {
  return new Date(SEED_ANCHOR_MS + hoursAfterAnchor * HOUR_MS).toISOString();
}

function expectSeedInsideDefaultWindow(): void {
  expectFixtureInsideDefaultDateWindow(
    SESSION_ONE_ACTIVITY_AT,
    `Seeded "${SESSION_ONE}" lastActivityAt`
  );
  expectFixtureInsideDefaultDateWindow(
    SESSION_TWO_ACTIVITY_AT,
    `Seeded "${SESSION_TWO}" lastActivityAt`
  );
}
