import { expect, type Locator, type Page } from "@playwright/test";
import { TABLE_FILTER_DEFAULT_LABELS } from "@repo/design-system/components/ui/table-filters.ts";

type ControlName = string | RegExp;

const DEFAULT_FILTER_NAME = TABLE_FILTER_DEFAULT_LABELS.filterButton;

export function filterPanel(
  page: Page,
  filterName: ControlName = DEFAULT_FILTER_NAME
): Locator {
  return page.getByRole("dialog", { exact: true, name: filterName });
}

export async function openFilterPanel(
  page: Page,
  filterName: ControlName = DEFAULT_FILTER_NAME
): Promise<Locator> {
  const trigger = page
    .getByRole("button", { exact: true, name: filterName })
    .filter({ visible: true })
    .first();
  if ((await trigger.getAttribute("aria-expanded")) !== "true") {
    await trigger.click();
  }
  const panel = filterPanel(page, filterName);
  await expect(panel).toBeVisible();
  return panel;
}

export async function openFilterFieldMenu(
  page: Page,
  filterName: ControlName = DEFAULT_FILTER_NAME
): Promise<Locator> {
  const panel = await openFilterPanel(page, filterName);
  await panel
    .getByRole("button", {
      exact: true,
      name: TABLE_FILTER_DEFAULT_LABELS.addFilter,
    })
    .click();
  const menus = page.getByRole("menu");
  await expect(menus).toHaveCount(1);
  return menus.first();
}

export function quickFilterChips(panel: Locator): Locator {
  return panel.locator("button[aria-pressed]");
}

export async function closeFilterPanel(
  page: Page,
  filterName: ControlName = DEFAULT_FILTER_NAME
): Promise<void> {
  const menus = page.getByRole("menu");
  for (let open = await menus.count(); open > 0; open = await menus.count()) {
    await page.keyboard.press("Escape");
    await expect.poll(() => menus.count()).toBeLessThan(open);
  }
  await page.keyboard.press("Escape");
  await expect(filterPanel(page, filterName)).toHaveCount(0);
}

export async function openSortPopover(
  page: Page,
  sortName: ControlName
): Promise<void> {
  const trigger = page
    .getByRole("button", { name: sortName })
    .filter({ visible: true })
    .first();
  if ((await trigger.getAttribute("aria-expanded")) !== "true") {
    await trigger.click();
  }
}

export async function changeSortDirection(
  page: Page,
  {
    from,
    position,
    to,
  }: {
    from: SortDirectionLabel;
    position: number;
    to: SortDirectionLabel;
  }
): Promise<void> {
  const select = page.getByRole("combobox", {
    exact: true,
    name: `Sort ${position} direction`,
  });
  await expect(select).toHaveText(from);
  await select.click();
  await page.getByRole("option", { exact: true, name: to }).click();
  await expect(select).toHaveText(to);
}

type SortDirectionLabel = "Ascending" | "Descending";
