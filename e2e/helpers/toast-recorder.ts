import type { Page } from "@playwright/test";

export const TOAST_ROOT = "[data-sonner-toast]";

declare global {
  // biome-ignore lint/style/useConsistentTypeDefinitions: Global DOM Window must be interface-merged; a type alias cannot augment it.
  interface Window {
    __e2eSeenToastTexts?: string[];
  }
}

export async function recordToasts(page: Page): Promise<void> {
  await page.evaluate((toastRoot) => {
    if (window.__e2eSeenToastTexts) {
      return;
    }
    const seen: string[] = [];
    window.__e2eSeenToastTexts = seen;
    const recorded = new WeakSet<Element>();
    const collect = () => {
      for (const toast of document.querySelectorAll(toastRoot)) {
        const text = toast.textContent?.trim() ?? "";
        if (text && !recorded.has(toast)) {
          recorded.add(toast);
          seen.push(text);
        }
      }
    };
    collect();
    new MutationObserver(collect).observe(document.body, {
      characterData: true,
      childList: true,
      subtree: true,
    });
  }, TOAST_ROOT);
}

export async function readSeenToastTexts(page: Page): Promise<string[]> {
  const seen = await page.evaluate(() =>
    window.__e2eSeenToastTexts ? [...window.__e2eSeenToastTexts] : null
  );
  if (seen === null) {
    throw new Error("recordToasts was not installed on this page's document");
  }
  return seen;
}
