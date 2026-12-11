import { expect, type Locator, type Page } from "@playwright/test";

const CLEAR_SELECTION = "Clear selection";
const SEARCH_PLACEHOLDER = "Search projects…";

export async function expectContentSizedProjectPicker(
  page: Page,
  trigger: Locator,
  projectName: string
): Promise<void> {
  await trigger.click();
  const panel = page.locator(
    '[data-slot="popover-content"][data-state="open"]'
  );
  const search = panel.getByPlaceholder(SEARCH_PLACEHOLDER);
  await expect(panel.getByText(projectName, { exact: true })).toBeVisible();
  await expect(
    panel.getByRole("option", { exact: true, name: CLEAR_SELECTION })
  ).toBeVisible();
  await expect(search).toBeFocused();

  const triggerBounds = await trigger.boundingBox();
  if (!triggerBounds) {
    throw new Error("Expected an owning-project trigger with layout");
  }
  const layout = await panel.evaluate(
    async (element, captions) => {
      await document.fonts.ready;
      await Promise.all(
        element.getAnimations().map((animation) => animation.finished)
      );
      const input = element.querySelector<HTMLInputElement>(
        '[data-slot="command-input"]'
      );
      const context = document.createElement("canvas").getContext("2d");
      if (!(input && context)) {
        throw new Error("Expected the project search input and text metrics");
      }
      const style = getComputedStyle(input, "::placeholder");
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const { left, right, width } = element.getBoundingClientRect();
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      const lines = new Map<string, number>();
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        const value = text.textContent?.trim();
        if (value && captions.includes(value)) {
          const range = document.createRange();
          range.selectNodeContents(text);
          lines.set(value, range.getClientRects().length);
        }
      }
      return {
        fitsViewport:
          left >= 0 && right <= document.documentElement.clientWidth,
        labelLines: captions.map((caption) => lines.get(caption)),
        placeholderWidth: context.measureText(input.placeholder).width,
        searchWidth: input.clientWidth,
        width,
      };
    },
    [CLEAR_SELECTION, projectName]
  );

  await page.keyboard.press("Escape");
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(trigger).toBeFocused();
  expect(Math.abs(layout.width - triggerBounds.width)).toBeGreaterThan(1);
  expect(layout.fitsViewport).toBe(true);
  expect(layout.searchWidth).toBeGreaterThanOrEqual(layout.placeholderWidth);
  expect(layout.labelLines).toEqual([1, 1]);
}
