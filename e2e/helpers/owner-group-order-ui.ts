import { expect, type Locator, type Page } from "@playwright/test";
import {
  escapeRegExp,
  expectSectionHeader,
  groupSectionHeader,
  orderedSectionLabels,
  pickCompactArtifactListGroupBy,
  readArtifactListToolbarFold,
} from "./group-sections.ts";
import {
  EXPECTED_OWNER_BANDS,
  OWNER_BAND_LABELS,
} from "./owner-group-order-fixture.ts";

const PRIMARY_GROUPING_FIELD = "Primary grouping field";
const VIEW_NAME_PLACEHOLDER = "My view";
const SAVE_VIEW = "Save view";
const SAVE_CURRENT_VIEW = "Save current view";
const GROUP_MENU_TRIGGER = /^Groups?(?:: \d+)?$/;
const BAND_TOGGLE_SELECTOR = "[data-grid-group-header] button[aria-expanded]";

export async function expectOwnerBands(
  page: Page,
  timeout: number
): Promise<void> {
  await expect
    .poll(() => orderedSectionLabels(page, OWNER_BAND_LABELS), { timeout })
    .toEqual(OWNER_BAND_LABELS);
  for (const [label, count] of EXPECTED_OWNER_BANDS) {
    await expectSectionHeader(page, { label, count, timeout });
  }
}

export function ownerBandOrder(page: Page): Promise<string[]> {
  return orderedSectionLabels(page, OWNER_BAND_LABELS);
}

export function firstBand(page: Page): Locator {
  return page.locator(BAND_TOGGLE_SELECTOR).first();
}

export function ownerBand(page: Page, label: string): Locator {
  return groupSectionHeader(page, label);
}

export async function expectBandOpen(
  page: Page,
  label: string,
  open: boolean
): Promise<void> {
  await expect(ownerBand(page, label)).toHaveAttribute(
    "aria-expanded",
    String(open)
  );
}

export async function expectEveryBandOpen(page: Page): Promise<void> {
  const toggles = page.locator(BAND_TOGGLE_SELECTOR);
  await expect.poll(() => toggles.count()).toBeGreaterThan(0);
  await expect
    .poll(() =>
      toggles.evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute("aria-expanded"))
      )
    )
    .not.toContain("false");
}

export async function selectPrimaryGrouping(
  page: Page,
  fieldLabel: string
): Promise<void> {
  const groupMenu = page.getByRole("button", { name: GROUP_MENU_TRIGGER });
  const folded = await readArtifactListToolbarFold(page, () =>
    expect(groupMenu).toBeVisible({ timeout: 1000 })
  );
  if (folded) {
    await pickCompactArtifactListGroupBy(page, fieldLabel);
    return;
  }
  await groupMenu.click();
  await page
    .getByRole("combobox", { exact: true, name: PRIMARY_GROUPING_FIELD })
    .click();
  await page.getByRole("option", { exact: true, name: fieldLabel }).click();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("dialog").filter({
      has: page.getByRole("combobox", {
        exact: true,
        name: PRIMARY_GROUPING_FIELD,
      }),
    })
  ).toHaveCount(0);
}

function viewsTrigger(page: Page, known: readonly string[]): Locator {
  const names = ["Views", ...known].map(escapeRegExp).join("|");
  return page
    .getByRole("button", { name: new RegExp(`^(?:${names})$`) })
    .first();
}

export async function saveCurrentView(
  page: Page,
  name: string,
  known: readonly string[]
): Promise<void> {
  await viewsTrigger(page, known).click();
  await page.getByRole("menuitem", { name: SAVE_CURRENT_VIEW }).click();
  await page.getByPlaceholder(VIEW_NAME_PLACEHOLDER).fill(name);
  await page.getByRole("button", { exact: true, name: SAVE_VIEW }).click();
  await expect(viewsTrigger(page, [name])).toBeVisible();
}

export async function applyView(
  page: Page,
  name: string,
  known: readonly string[]
): Promise<void> {
  await viewsTrigger(page, known).click();
  await page.getByRole("menuitem", { exact: true, name }).click();
  await expect(viewsTrigger(page, [name])).toBeVisible();
}
