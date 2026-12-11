import { expect, type Locator, type Page } from "@playwright/test";
import { MIN_USABLE_SCROLL_BAND_PX } from "./list-surface-row-link";

export async function expectSurfaceOwnsRowScroll({
  page,
  pinnedControls,
  scrollBand,
  surface,
}: {
  page: Page;
  pinnedControls: readonly Locator[];
  scrollBand: Locator;
  surface: Locator;
}): Promise<void> {
  const viewport = page.viewportSize();
  if (viewport === null) {
    throw new Error("expectSurfaceOwnsRowScroll needs a fixed viewport");
  }

  await expect
    .poll(
      () =>
        surface.evaluate((element) => element.getBoundingClientRect().bottom),
      { message: "the list surface should end inside the host viewport" }
    )
    .toBeLessThanOrEqual(viewport.height + 1);

  await expect
    .poll(
      () =>
        scrollBand.evaluate(
          (element, minHeight) => ({
            bottomInViewport:
              element.getBoundingClientRect().bottom <=
              globalThis.innerHeight + 1,
            overflows: element.scrollHeight > element.clientHeight,
            usable: element.clientHeight >= minHeight,
          }),
          MIN_USABLE_SCROLL_BAND_PX
        ),
      { message: "the row band should be bounded and hold more rows than fit" }
    )
    .toEqual({ bottomInViewport: true, overflows: true, usable: true });

  for (const control of pinnedControls) {
    await expect(control).toBeInViewport({ ratio: 1 });
  }

  const lastRowLink = scrollBand.getByRole("gridcell").getByRole("link").last();
  await expect(lastRowLink).not.toBeInViewport();

  await scrollBand.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect
    .poll(() => scrollBand.evaluate((element) => element.scrollTop), {
      message: "the row band should scroll toward its later rows",
    })
    .toBeGreaterThan(0);
  await expect(lastRowLink).toBeInViewport();

  for (const control of pinnedControls) {
    await expect(control).toBeInViewport({ ratio: 1 });
  }
}
