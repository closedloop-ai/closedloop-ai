import { expect, type Page } from "@playwright/test";
import type { DateRange } from "@repo/app/shared/lib/format-utils.ts";
import { sharedWindowRecordKey } from "@repo/app/shared/remembered-view/testing/shared-window-record-key.ts";

const SIGNED_OUT_WINDOW_RECORD_KEY = sharedWindowRecordKey("desktop");

export async function seedSignedOutDesktopWindow(
  page: Page,
  range: DateRange
): Promise<void> {
  const stored = await page.evaluate(
    ({ key, value }) => {
      const serialized = JSON.stringify(value);
      localStorage.setItem(key, serialized);
      window.dispatchEvent(
        new StorageEvent("storage", { key, newValue: serialized })
      );
      return localStorage.getItem(key);
    },
    { key: SIGNED_OUT_WINDOW_RECORD_KEY, value: { dateRange: range } }
  );
  expect(stored).toBe(JSON.stringify({ dateRange: range }));
}
