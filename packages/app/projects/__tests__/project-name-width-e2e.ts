import { expect, type Locator } from "@playwright/test";

const EDIT_ARTIFACT_NAME = /^Edit artifact name for/;

export async function expectProjectNameUsesAvailableWidth(
  row: Locator
): Promise<number> {
  const link = row.locator("[data-grid-lead-cell] a").first();
  await expect(link).toBeVisible();
  const geometry = await link.evaluate((element) => {
    const title = element.querySelector("span > span:last-child");
    const parent = element.parentElement;
    if (!(title instanceof HTMLElement && parent)) {
      throw new Error("Expected the editable project title");
    }
    return {
      reserved:
        parent.getBoundingClientRect().width -
        element.getBoundingClientRect().width,
      rem: Number.parseFloat(
        globalThis.getComputedStyle(globalThis.document.documentElement)
          .fontSize
      ),
      titleWidth: title.clientWidth,
      titleScrollWidth: title.scrollWidth,
    };
  });
  expect(geometry.titleScrollWidth).toBeGreaterThan(geometry.titleWidth);
  expect(geometry.reserved).toBeLessThanOrEqual(3 * geometry.rem + 1);
  await expect(
    row.getByRole("button", { name: EDIT_ARTIFACT_NAME })
  ).toBeAttached();
  return geometry.titleWidth;
}
