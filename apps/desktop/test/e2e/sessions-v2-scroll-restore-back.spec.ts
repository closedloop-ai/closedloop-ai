import { expect, type Locator, test } from "@playwright/test";
import { breadcrumbParentLink, gotoHash } from "./helpers/desktop-app";
import type { SessionListSeed } from "./helpers/seed-branches-db";
import {
  cleanupSeededSessionsDirs,
  makeSeededSessionsDirs,
} from "./helpers/seeded-sessions-list";
import {
  expectGridTableV2Mounted,
  SCROLL_BAND_TEST_ID,
  SEEDED_SESSIONS_V2_MOUNT_TIMEOUT_MS,
  withSeededSessionsV2List,
} from "./helpers/seeded-sessions-v2-list";

const SESSIONS_BREADCRUMB = "Sessions";
const CONTENT_VIEWPORT_TEST_ID = "desktop-content-viewport";
const MINUTE_MS = 60_000;

const ARIA_HEADER_ROW_COUNT = 1;

const SEEDED_ROW_COUNT = 60;

function rowName(index: number): string {
  return `ISS-12471 scroll ${String(index + 1).padStart(2, "0")}`;
}

const SEEDED_SESSIONS: SessionListSeed[] = Array.from(
  { length: SEEDED_ROW_COUNT },
  (_unused, index) => {
    const at = new Date(Date.now() - (index + 1) * MINUTE_MS).toISOString();
    return {
      at,
      lastActivityAt: at,
      name: rowName(index),
      sessionId: `iss-12471-scroll-${String(index + 1).padStart(2, "0")}`,
      status: "inactive",
    };
  }
);

test.describe("Desktop Sessions v2 scroll restoration (ISS-12471)", () => {
  test("returns from a windowed session list at the offset the band was left at", async () => {
    test.setTimeout(300_000);

    const dirs = makeSeededSessionsDirs("desktop-v2-scroll-restore");
    try {
      await withSeededSessionsV2List(
        dirs,
        {
          featureFlags: {},
          readyRowName: rowName(0),
          sessions: SEEDED_SESSIONS,
        },
        async (page, panel) => {
          const scrollBand = panel.getByTestId(SCROLL_BAND_TEST_ID);
          const contentViewport = page.getByTestId(CONTENT_VIEWPORT_TEST_ID);

          await gotoHash(page, "/sessions");
          await expect(scrollBand).toBeVisible({
            timeout: SEEDED_SESSIONS_V2_MOUNT_TIMEOUT_MS,
          });
          await expect
            .poll(
              async () => {
                await scrollToEnd(scrollBand);
                return rowPopulation(panel);
              },
              { timeout: SEEDED_SESSIONS_V2_MOUNT_TIMEOUT_MS }
            )
            .toBe(SEEDED_ROW_COUNT);
          await scrollBand.evaluate((band) => {
            band.scrollTop = 0;
          });

          expect(await paintedRowCount(scrollBand)).toBeLessThan(
            SEEDED_ROW_COUNT
          );

          await expect
            .poll(() => overflow(scrollBand), {
              timeout: SEEDED_SESSIONS_V2_MOUNT_TIMEOUT_MS,
            })
            .toBeGreaterThan(0);
          expect(await overflow(contentViewport)).toBe(0);
          expect(await offsetOf(scrollBand)).toBe(0);

          const openedHref = await centerPaintedRow(scrollBand);
          const leftAt = await offsetOf(scrollBand);
          expect(leftAt).toBeGreaterThan(80);

          await scrollBand.evaluate((band) => {
            band.dataset.iss12471LeftAt = "1";
          });

          const openedRow = panel.locator(`a[href="${openedHref}"]`);
          await openedRow.click();
          await expect(
            breadcrumbParentLink(page, SESSIONS_BREADCRUMB)
          ).toBeVisible({ timeout: SEEDED_SESSIONS_V2_MOUNT_TIMEOUT_MS });

          await breadcrumbParentLink(page, SESSIONS_BREADCRUMB).click();
          await expect(panel).toBeVisible({
            timeout: SEEDED_SESSIONS_V2_MOUNT_TIMEOUT_MS,
          });
          await expectGridTableV2Mounted(panel);
          await expect(scrollBand).not.toHaveAttribute("data-iss12471-left-at");

          await expect
            .poll(() => offsetOf(scrollBand), {
              timeout: SEEDED_SESSIONS_V2_MOUNT_TIMEOUT_MS,
            })
            .toBe(leftAt);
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
    throw new Error(
      "the Sessions grid published no aria-rowcount, so the body is not windowed"
    );
  }
  return Number(rowCount) - ARIA_HEADER_ROW_COUNT;
}

function paintedRowCount(scrollBand: Locator): Promise<number> {
  return scrollBand.evaluate(
    (band) => band.querySelectorAll('a[href^="#/sessions/"]').length
  );
}

function scrollToEnd(scrollBand: Locator): Promise<void> {
  return scrollBand.evaluate((band) => {
    band.scrollTop = band.scrollHeight;
  });
}

function offsetOf(element: Locator): Promise<number> {
  return element.evaluate((node) => node.scrollTop);
}

function overflow(element: Locator): Promise<number> {
  return element.evaluate((node) => node.scrollHeight - node.clientHeight);
}

function centerPaintedRow(scrollBand: Locator): Promise<string> {
  return scrollBand.evaluate((band) => {
    band.scrollTop = Math.min(400, band.scrollHeight - band.clientHeight);
    const bandRect = band.getBoundingClientRect();
    const bandCenter = bandRect.top + bandRect.height / 2;
    const rows = [
      ...band.querySelectorAll<HTMLAnchorElement>('a[href^="#/sessions/"]'),
    ];
    const nearest = rows.reduce<{ row: HTMLAnchorElement; gap: number } | null>(
      (best, row) => {
        const rect = row.getBoundingClientRect();
        const gap = Math.abs(rect.top + rect.height / 2 - bandCenter);
        return best && best.gap <= gap ? best : { gap, row };
      },
      null
    );
    if (!nearest) {
      throw new Error("the windowed Sessions body painted no row links");
    }
    const rect = nearest.row.getBoundingClientRect();
    band.scrollTop +=
      rect.top - bandRect.top - bandRect.height / 2 + rect.height / 2;
    return nearest.row.getAttribute("href") ?? "";
  });
}
