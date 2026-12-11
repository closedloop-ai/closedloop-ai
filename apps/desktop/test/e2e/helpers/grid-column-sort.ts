import { expect, type Locator, type Page } from "@playwright/test";

export const SORT_DIRECTION_ARIA = {
  ascending: "ascending",
  descending: "descending",
} as const;

export type GridSortDirection = keyof typeof SORT_DIRECTION_ARIA;

const SORT_MENU_ITEM: Record<GridSortDirection, string> = {
  ascending: "Sort ascending",
  descending: "Sort descending",
};

export async function sortColumnByOptionsMenu(
  page: Page,
  scope: Page | Locator,
  columnLabel: string,
  direction: GridSortDirection
): Promise<void> {
  await scope
    .getByRole("button", { exact: true, name: `${columnLabel} column options` })
    .locator("visible=true")
    .click();
  const item = page.getByRole("menuitem", {
    exact: true,
    name: SORT_MENU_ITEM[direction],
  });
  await expect(item).toBeVisible({ timeout: 30_000 });
  await item.click();
}
