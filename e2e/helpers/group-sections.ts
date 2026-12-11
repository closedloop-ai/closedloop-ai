import { expect, type Locator, type Page } from "@playwright/test";

const SECTION_HEADER_SELECTOR = "button[aria-expanded]";
const SECTION_LABEL_WHITESPACE = /\s+/g;
const REGEXP_SPECIAL_CHARS = /[\\^$.*+?()[\]{}|]/g;

export const CONTINUED_SECTION_MARKER = "(continued)";

export function groupSectionHeader(
  scope: Pick<Page, "locator">,
  label: string
): Locator {
  return scope
    .locator(SECTION_HEADER_SELECTOR)
    .filter({ hasText: sectionHeaderTextPattern(label) });
}

export function orderedSectionLabels(
  page: Page,
  labels: readonly string[]
): Promise<string[]> {
  return page.locator(SECTION_HEADER_SELECTOR).evaluateAll(
    (nodes, { candidateLabels, continuedSectionMarker }) => {
      const isDigits = (value: string): boolean => {
        if (value.length === 0) {
          return false;
        }
        return Array.from(value).every((character) => {
          const codePoint = character.charCodeAt(0);
          return codePoint >= 48 && codePoint <= 57;
        });
      };
      const isSectionHeaderSuffix = (value: string): boolean => {
        if (isDigits(value)) {
          return true;
        }
        if (!value.startsWith(continuedSectionMarker)) {
          return false;
        }
        const remainderAfterMarker = value
          .slice(continuedSectionMarker.length)
          .trim();
        return (
          remainderAfterMarker.length === 0 || isDigits(remainderAfterMarker)
        );
      };
      const normalizeWhitespace = (value: string): string => {
        let normalized = "";
        let previousWasWhitespace = false;
        for (const character of value.trim()) {
          if (character.trim() === "") {
            if (!previousWasWhitespace) {
              normalized += " ";
            }
            previousWasWhitespace = true;
          } else {
            normalized += character;
            previousWasWhitespace = false;
          }
        }
        return normalized;
      };
      const isLabelMatch = (text: string, label: string): boolean => {
        const normalized = normalizeWhitespace(text);
        if (!normalized.startsWith(label)) {
          return false;
        }
        return isSectionHeaderSuffix(normalized.slice(label.length).trim());
      };
      return nodes.flatMap((node) => {
        const text = node.textContent ?? "";
        const label = candidateLabels.find((candidate) =>
          isLabelMatch(text, candidate)
        );
        return label ? [label] : [];
      });
    },
    {
      candidateLabels: [...labels],
      continuedSectionMarker: CONTINUED_SECTION_MARKER,
    }
  );
}

export async function expectSectionHeader(
  page: Page,
  { label, count, timeout }: { label: string; count: number; timeout: number }
): Promise<void> {
  const header = groupSectionHeader(page, label);
  await expect(header).toHaveCount(1, { timeout });
  await expect(header.getByText(String(count), { exact: true })).toBeVisible({
    timeout,
  });
  await expect(header.getByText(CONTINUED_SECTION_MARKER)).toHaveCount(0);
}

export async function expectNoSectionHeader(
  page: Page,
  label: string,
  timeout: number
): Promise<void> {
  await expect(groupSectionHeader(page, label)).toHaveCount(0, { timeout });
}

export const VIEW_MENU_TRIGGER = { exact: true, name: "View" } as const;

export const GroupByLabel = {
  None: "None",
  Status: "Status",
  Assignee: "Assignee",
  Priority: "Priority",
} as const;
export type GroupByLabel = (typeof GroupByLabel)[keyof typeof GroupByLabel];

export async function selectGroupBy(
  page: Page,
  mode: GroupByLabel
): Promise<void> {
  await page.getByRole("button", VIEW_MENU_TRIGGER).click();
  await page
    .getByRole("radiogroup", { name: "Group by" })
    .getByRole("radio", { exact: true, name: mode })
    .click();
  await page.keyboard.press("Escape");
}

function sectionHeaderTextPattern(label: string): RegExp {
  const labelPattern = label
    .trim()
    .split(SECTION_LABEL_WHITESPACE)
    .map(escapeRegExp)
    .join(String.raw`\s+`);
  const continuedPattern = escapeRegExp(CONTINUED_SECTION_MARKER);
  return new RegExp(
    String.raw`^\s*${labelPattern}\s*(?:${continuedPattern}(?:\s*\d+)?|\d+)\s*$`
  );
}

export function escapeRegExp(value: string): string {
  return value.replace(REGEXP_SPECIAL_CHARS, "\\$&");
}

const COMPACT_GROUP_BY_TRIGGER = /^Group by/;
const COMPACT_SORT_SECTION_LABEL = "Sort by";
const TOOLBAR_SETTLE_TIMEOUT_MS = 15_000;

export async function clearArtifactListGrouping(page: Page): Promise<void> {
  const clearGroups = page.getByRole("button", {
    exact: true,
    name: "Clear groups",
  });
  const groupButton = page.getByRole("button", {
    exact: true,
    name: "Group",
  });
  const folded = await readArtifactListToolbarFold(page, async () => {
    if (await clearGroups.isVisible()) {
      await clearGroups.click();
    }
    await expect(groupButton).toBeVisible({ timeout: 1000 });
    await expect(clearGroups).toHaveCount(0, { timeout: 1000 });
  });
  if (folded) {
    await selectCompactArtifactListGroupBy(page, GroupByLabel.None);
  }
}

export async function readArtifactListToolbarFold(
  page: Page,
  settleExpanded: () => Promise<void>
): Promise<boolean> {
  const viewMenu = page.getByRole("button", VIEW_MENU_TRIGGER);
  let folded = false;
  await expect(async () => {
    folded = await viewMenu.isVisible();
    if (folded) {
      return;
    }
    await settleExpanded();
  }).toPass({ timeout: TOOLBAR_SETTLE_TIMEOUT_MS });
  return folded;
}

export async function selectCompactArtifactListGroupBy(
  page: Page,
  groupLabel: string
): Promise<void> {
  await pickCompactArtifactListGroupBy(page, groupLabel);
  await page.getByRole("button", VIEW_MENU_TRIGGER).click();
  await expect(
    page.getByRole("menuitem", {
      name: compactGroupByTriggerPattern(groupLabel),
    })
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
}

export async function pickCompactArtifactListGroupBy(
  page: Page,
  groupLabel: string
): Promise<void> {
  await page.getByRole("button", VIEW_MENU_TRIGGER).click();
  await page.getByRole("menuitem", { name: COMPACT_GROUP_BY_TRIGGER }).click();
  await page
    .getByRole("menu")
    .filter({ hasNotText: COMPACT_SORT_SECTION_LABEL })
    .getByRole("menuitemradio", { exact: true, name: groupLabel })
    .click();
  await expect(page.getByRole("menu")).toHaveCount(0);
}

function compactGroupByTriggerPattern(groupLabel: string): RegExp {
  return new RegExp(String.raw`^Group by\s*${escapeRegExp(groupLabel)}$`);
}
