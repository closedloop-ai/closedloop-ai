import { expect, type Locator, type Page } from "@playwright/test";
import type { DetailsFieldId } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-model";

const DETAILS_TAB_NAME = "Details";
const DETAILS_TAB_TIMEOUT_MS = 30_000;

export async function openSessionDetailsTab(page: Page): Promise<Locator> {
  const tab = page.getByRole("tab", { exact: true, name: DETAILS_TAB_NAME });
  await expect(tab).toBeVisible({ timeout: DETAILS_TAB_TIMEOUT_MS });
  await tab.click();
  const panel = page.getByRole("tabpanel", {
    exact: true,
    name: DETAILS_TAB_NAME,
  });
  await expect(panel).toBeVisible();
  return panel;
}

export function sessionDetailsRow(
  panel: Locator,
  fieldId: DetailsFieldId
): Locator {
  return panel.locator(`[data-details-field="${fieldId}"]`);
}

export function sessionDetailsDerivedValue(
  panel: Locator,
  fieldId: DetailsFieldId
): Locator {
  return sessionDetailsRow(panel, fieldId).locator(
    '[data-slot="tooltip-trigger"]'
  );
}
