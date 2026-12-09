import { expect, type Locator, type Page } from "@playwright/test";

export async function ownerWidth(page: Page): Promise<number> {
  const label =
    (await page
      .getByRole("button", { name: OWNER_RESIZE_HANDLE })
      .getAttribute("aria-label")) ?? "";
  return Number(PIXELS_WIDE.exec(label)?.[1]);
}

export function headerOrder(page: Page): Promise<string[]> {
  return page
    .locator('[role="columnheader"][data-column-id]')
    .evaluateAll((headers) =>
      headers.flatMap((header) => {
        const id = header.getAttribute("data-column-id");
        return id && id !== "__leading__" ? [id] : [];
      })
    );
}

export async function openColumnOptions(page: Page, column: string) {
  const header = page.locator(
    `[role="columnheader"][data-column-id="${column}"]`
  );
  await header.hover();
  await header.getByRole("button", { name: COLUMN_OPTIONS }).click();
}

export async function expectProjectDetailUpdatedDateAndStatusResize(
  page: Page,
  openRow: Locator,
  fittedStatusWidth: number
) {
  const updated = openRow.locator('[data-column-id="updated"] > span');
  await expect(updated).toHaveText("Sep 30, 2026");
  await expect(updated).toHaveCSS("white-space", "nowrap");
  await expect
    .poll(() =>
      updated.evaluate((cell) => {
        const text = cell.ownerDocument.createRange();
        text.selectNodeContents(cell);
        return (
          text.getBoundingClientRect().width <=
          cell.getBoundingClientRect().width
        );
      })
    )
    .toBe(true);

  const statusColumn = page.locator(
    '[role="columnheader"][data-column-id="status"]'
  );
  await statusColumn
    .getByRole("button", { name: STATUS_RESIZE_HANDLE })
    .press("ArrowLeft");
  await expect
    .poll(() =>
      statusColumn.evaluate((column) => column.getBoundingClientRect().width)
    )
    .toBeLessThan(fittedStatusWidth);

  const statusLabels = page.locator(
    '[role="gridcell"][data-column-id="status"] span.truncate'
  );
  await expect
    .poll(() =>
      statusLabels.evaluateAll((labels) =>
        labels.some((label) => label.scrollWidth > label.clientWidth)
      )
    )
    .toBe(true);
}

export const OWNER_RESIZE_HANDLE = /^Resize Owner column/;
const PIXELS_WIDE = /(\d+) pixels wide/;
const COLUMN_OPTIONS = /column options$/;
const STATUS_RESIZE_HANDLE = /^Resize Status column/;
