import type { Locator, Page } from "@playwright/test";

export type StartupBarFrame = {
  counter: string | null;
  exiting: boolean;
  label: string | null;
};

const FRAMES_KEY = "__clStartupBarFrames";

export async function recordStartupBarFrames(page: Page): Promise<void> {
  await page.evaluate((key) => {
    const frames: {
      counter: string | null;
      exiting: boolean;
      label: string | null;
    }[] = [];
    let previous = "";
    const record = () => {
      let surface = document.querySelector('[role="progressbar"]');
      while (surface && getComputedStyle(surface).position !== "fixed") {
        surface = surface.parentElement;
      }
      if (!surface) {
        previous = "";
        return;
      }
      const frame = {
        counter:
          surface.querySelector(".tabular-nums")?.textContent?.trim() ?? null,
        exiting: surface.hasAttribute("data-exiting"),
        label:
          surface.querySelector('[role="status"]')?.textContent?.trim() ?? null,
      };
      const serialized = JSON.stringify(frame);
      if (serialized !== previous) {
        previous = serialized;
        frames.push(frame);
      }
    };
    Reflect.set(window, key, frames);
    new MutationObserver(record).observe(document.documentElement, {
      attributes: true,
      characterData: true,
      childList: true,
      subtree: true,
    });
    record();
  }, FRAMES_KEY);
}

export function readStartupBarFrames(page: Page): Promise<StartupBarFrame[]> {
  return page.evaluate(
    (key): StartupBarFrame[] => Reflect.get(window, key) ?? [],
    FRAMES_KEY
  );
}

/**
 * The startup bar's attention-stage headline (`getHeadline` for
 * `NeedsAttention`), with and without a saved-session count.
 */
export const STARTUP_BAR_ATTENTION_HEADLINE =
  /^(?:Session library needs attention|[\d,]+ saved sessions? still available)$/;

/**
 * The bar's own surface around one of its progress elements: the nearest
 * ancestor carrying the banner's `fixed` class.
 */
export function startupBarSurface(progressbar: Locator): Locator {
  return progressbar.locator(
    "xpath=ancestor::div[contains(concat(' ', normalize-space(@class), ' '), ' fixed ')][1]"
  );
}
