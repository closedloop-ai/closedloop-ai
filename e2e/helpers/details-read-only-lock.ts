import { expect, type Locator } from "@playwright/test";
import type { DetailsFieldId } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-model";
import { automaticReason } from "@repo/app/shared/lib/details-lock-copy";

export async function expectDerivedRowLockWording(
  details: Locator,
  fieldId: DetailsFieldId
): Promise<void> {
  const row = details.locator(`[data-details-field="${fieldId}"]`);
  await row.locator('[data-slot="tooltip-trigger"]').first().hover();
  await expect(
    row.page().getByRole("tooltip").filter({ hasText: automaticReason })
  ).toBeVisible();
}
