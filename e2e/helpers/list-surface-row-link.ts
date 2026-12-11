import { expect, type Locator, type Page } from "@playwright/test";

export const NARROW_VIEWPORT_390 = { height: 760, width: 390 } as const;

export const MIN_USABLE_SCROLL_BAND_PX = 96;

export async function clickRowLinkInScrollBand(
  rowLink: Locator,
  scrollBandTestId: string
): Promise<void> {
  await expect(rowLink).toBeVisible({ timeout: 30_000 });
  const band = scrollBandHolding(rowLink, scrollBandTestId);
  await expect
    .poll(() => band.evaluate((element) => element.clientHeight), {
      message: `${scrollBandTestId} should leave a clickable row`,
    })
    .toBeGreaterThanOrEqual(MIN_USABLE_SCROLL_BAND_PX);
  await rowLink.click();
}

export async function expectNoHorizontalOverflow(
  page: Page,
  surfaceName: string
): Promise<void> {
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
      { message: `${surfaceName} should not overflow horizontally` }
    )
    .toBeLessThanOrEqual(1);
}

function scrollBandHolding(
  rowLink: Locator,
  scrollBandTestId: string
): Locator {
  return rowLink.locator(
    `xpath=ancestor::*[@data-testid='${scrollBandTestId}'][1]`
  );
}
