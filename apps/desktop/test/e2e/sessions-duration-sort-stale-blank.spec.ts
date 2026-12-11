import { expect, type Locator, type Page, test } from "@playwright/test";
import { sortColumnByOptionsMenu } from "./helpers/grid-column-sort";
import type { SessionListSeed } from "./helpers/seed-branches-db";
import {
  cleanupSeededSessionsDirs,
  makeSeededSessionsDirs,
  withSeededSessionsList,
} from "./helpers/seeded-sessions-list";

const HOUR_MS = 3_600_000;

const BLANK_SILENT_MS = 30 * HOUR_MS;
const SHORT_SPAN_MS = 10 * HOUR_MS;
const LONG_SPAN_MS = 50 * HOUR_MS;

type SortedDirection = "ascending" | "descending";

const BLANK_ROW = "duration unended blank row";
const LONG_ROW = "duration long measured row";
const SHORT_ROW = "duration short measured row";

const SEEDED_ROW_NAME_PATTERN =
  /^duration (unended blank|long measured|short measured) row$/;

function seededSessions(): SessionListSeed[] {
  const now = Date.now();
  const iso = (msAgo: number) => new Date(now - msAgo).toISOString();
  return [
    {
      at: iso(BLANK_SILENT_MS),
      endedAt: null,
      lastActivityAt: iso(BLANK_SILENT_MS),
      name: BLANK_ROW,
      sessionId: "iss-6270-duration-blank",
      status: "inactive",
      updatedAt: iso(60_000),
    },
    {
      at: iso(35 * HOUR_MS + LONG_SPAN_MS),
      endedAt: iso(35 * HOUR_MS),
      lastActivityAt: iso(35 * HOUR_MS),
      name: LONG_ROW,
      sessionId: "iss-6270-duration-long",
      status: "completed",
    },
    {
      at: iso(40 * HOUR_MS + SHORT_SPAN_MS),
      endedAt: iso(40 * HOUR_MS),
      lastActivityAt: iso(40 * HOUR_MS),
      name: SHORT_ROW,
      sessionId: "iss-6270-duration-short",
      status: "completed",
    },
  ];
}

const DEFAULT_ROW_ORDER = [BLANK_ROW, LONG_ROW, SHORT_ROW];

const DURATION_ROW_ORDER: Record<SortedDirection, string[]> = {
  ascending: [SHORT_ROW, LONG_ROW, BLANK_ROW],
  descending: [LONG_ROW, SHORT_ROW, BLANK_ROW],
};

test.describe("Desktop Sessions Duration sort keeps blank rows last (ISS-6270)", () => {
  test("a terminal row with no recorded end has a blank Duration cell and sorts below every measured span", async () => {
    test.setTimeout(180_000);
    const dirs = makeSeededSessionsDirs("iss6270-duration");
    try {
      await withSeededSessionsList(dirs, seededSessions(), async (page) => {
        const rowNames = seededRowNames(page);
        await expect(rowNames).toHaveText(DEFAULT_ROW_ORDER, {
          timeout: 30_000,
        });

        await expect(durationCell(page, BLANK_ROW)).toHaveCount(1, {
          timeout: 30_000,
        });
        await expect(emptyDurationCell(page, BLANK_ROW)).toHaveCount(1);
        await expect(emptyDurationCell(page, LONG_ROW)).toHaveCount(0);
        await expect(emptyDurationCell(page, SHORT_ROW)).toHaveCount(0);

        const durationHeader = page
          .locator('[role="columnheader"][data-column-id="duration"]')
          .locator("visible=true");
        await expect(durationHeader).toHaveAttribute("aria-sort", "none", {
          timeout: 30_000,
        });

        await sortColumnByOptionsMenu(page, page, "Duration", "descending");
        await expect(durationHeader).toHaveAttribute("aria-sort", "descending");
        await expect(rowNames).toHaveText(DURATION_ROW_ORDER.descending, {
          timeout: 30_000,
        });

        await sortColumnByOptionsMenu(page, page, "Duration", "ascending");
        await expect(durationHeader).toHaveAttribute("aria-sort", "ascending");
        await expect(rowNames).toHaveText(DURATION_ROW_ORDER.ascending, {
          timeout: 30_000,
        });

        await expect(emptyDurationCell(page, BLANK_ROW)).toHaveCount(1);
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

function durationCell(page: Page, rowName: string): Locator {
  return page
    .getByRole("row")
    .filter({ has: page.getByRole("link", { exact: true, name: rowName }) })
    .locator('[data-column-id="duration"]')
    .locator("visible=true");
}

function emptyDurationCell(page: Page, rowName: string): Locator {
  return durationCell(page, rowName).locator('[data-slot="grid-empty-value"]');
}
