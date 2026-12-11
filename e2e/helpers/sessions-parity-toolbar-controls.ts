import type { Locator, Page } from "@playwright/test";

const EXACT = { exact: true } as const;

export const SESSIONS_OPTIONS_TRIGGER = { ...EXACT, name: "Options" } as const;
export const SESSIONS_GROUP_TRIGGER = { ...EXACT, name: "Group" } as const;

const PRIMARY_GROUPING_FIELD = "Primary grouping field";

export function sessionsColumnOptionRow(page: Page, label: string): Locator {
  return page.getByRole("menuitem", { ...EXACT, name: label });
}

export async function groupSessionsByField(
  page: Page,
  fieldLabel: string
): Promise<void> {
  await page.getByRole("button", SESSIONS_GROUP_TRIGGER).click();
  await page
    .getByRole("combobox", { ...EXACT, name: PRIMARY_GROUPING_FIELD })
    .click();
  await page.getByRole("option", { ...EXACT, name: fieldLabel }).click();
}
