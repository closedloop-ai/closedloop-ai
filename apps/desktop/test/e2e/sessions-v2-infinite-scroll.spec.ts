import { expect, type Locator, test } from "@playwright/test";
import { gotoHash } from "./helpers/desktop-app";
import type { SessionListSeed } from "./helpers/seed-branches-db";
import {
  cleanupSeededSessionsDirs,
  makeSeededSessionsDirs,
} from "./helpers/seeded-sessions-list";
import {
  SCROLL_BAND_TEST_ID,
  SEEDED_SESSIONS_V2_MOUNT_TIMEOUT_MS,
  withSeededSessionsV2List,
} from "./helpers/seeded-sessions-v2-list";

const MINUTE_MS = 60_000;

const LIST_PAGE_SIZE = 25;

const SEEDED_ROW_COUNT = LIST_PAGE_SIZE * 5 + 5;

const ARIA_HEADER_ROW_COUNT = 1;

const ROW_NUMBER_DIGITS = 3;

function rowName(index: number): string {
  return `ISS-13034 walk ${String(index + 1).padStart(ROW_NUMBER_DIGITS, "0")}`;
}

const SEEDED_SESSIONS: SessionListSeed[] = Array.from(
  { length: SEEDED_ROW_COUNT },
  (_unused, index) => {
    const at = new Date(Date.now() - (index + 1) * MINUTE_MS).toISOString();
    return {
      at,
      lastActivityAt: at,
      name: rowName(index),
      sessionId: `iss-13034-walk-${String(index + 1).padStart(ROW_NUMBER_DIGITS, "0")}`,
      status: "inactive",
    };
  }
);

test.describe("Desktop Sessions continuous loading (ISS-13034)", () => {
  test("loads the next keyset page as the list is scrolled to its end", async () => {
    test.setTimeout(300_000);

    const dirs = makeSeededSessionsDirs("desktop-v2-infinite-scroll");
    try {
      await withSeededSessionsV2List(
        dirs,
        {
          featureFlags: {},
          readyRowName: rowName(0),
          sessions: SEEDED_SESSIONS,
        },
        async (page, panel) => {
          await gotoHash(page, "/sessions?page=3");
          const scrollBand = panel.getByTestId(SCROLL_BAND_TEST_ID);
          await expect(scrollBand).toBeVisible({
            timeout: SEEDED_SESSIONS_V2_MOUNT_TIMEOUT_MS,
          });
          await expect(
            panel.getByRole("link", { name: rowName(0), exact: true })
          ).toBeVisible({ timeout: SEEDED_SESSIONS_V2_MOUNT_TIMEOUT_MS });

          const firstLoad = await rowPopulation(panel);
          expect(firstLoad).toBeGreaterThanOrEqual(LIST_PAGE_SIZE);
          expect(firstLoad).toBeLessThan(SEEDED_ROW_COUNT);

          await expect
            .poll(
              async () => {
                await scrollToEnd(scrollBand);
                return rowPopulation(panel);
              },
              { timeout: SEEDED_SESSIONS_V2_MOUNT_TIMEOUT_MS }
            )
            .toBe(SEEDED_ROW_COUNT);

          await scrollToEnd(scrollBand);
          await expect(
            panel.getByRole("link", {
              name: rowName(SEEDED_ROW_COUNT - 1),
              exact: true,
            })
          ).toBeVisible({ timeout: SEEDED_SESSIONS_V2_MOUNT_TIMEOUT_MS });
          expect(await rowPopulation(panel)).toBe(SEEDED_ROW_COUNT);
        }
      );
    } finally {
      cleanupSeededSessionsDirs(dirs);
    }
  });
});

async function rowPopulation(panel: Locator): Promise<number> {
  const rowCount = await panel
    .getByRole("grid")
    .first()
    .getAttribute("aria-rowcount");
  if (rowCount === null) {
    throw new Error("the Sessions grid published no aria-rowcount");
  }
  return Number(rowCount) - ARIA_HEADER_ROW_COUNT;
}

function scrollToEnd(scrollBand: Locator): Promise<void> {
  return scrollBand.evaluate((band) => {
    band.scrollTop = band.scrollHeight;
    band.dispatchEvent(new Event("scroll"));
  });
}
