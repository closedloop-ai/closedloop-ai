import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";

export async function hideEveryOfferedColumn(
  page: Page,
  grid: Locator
): Promise<void> {
  const options = page
    .getByRole("button", { exact: true, name: "Options" })
    .filter({ visible: true });
  await options.click();
  await expect(page.getByRole("menuitem").first()).toBeVisible();
  const offered = new Set(
    (await page.getByRole("menuitem").allTextContents()).map((name) =>
      name.trim()
    )
  );
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menuitem")).toHaveCount(0);
  await expect
    .poll(() => grid.getByRole("columnheader").count())
    .toBeGreaterThan(1);
  const labels: string[] = [];
  for (const label of offered) {
    const header = grid.getByRole("columnheader", { exact: true, name: label });
    if ((await header.count()) > 0) {
      labels.push(label);
    }
  }
  expect(labels.length).toBeGreaterThan(0);
  for (const label of labels) {
    await options.click();
    await page.getByRole("menuitem", { exact: true, name: label }).click();
    await page.keyboard.press("Escape");
    await expect(
      grid.getByRole("columnheader", { exact: true, name: label })
    ).toHaveCount(0);
  }
}
