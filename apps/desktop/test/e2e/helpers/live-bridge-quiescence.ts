import { expect, type Page } from "@playwright/test";
import { LIVE_BRIDGE_INVALIDATION_THROTTLE_MS } from "@repo/app/shared/hooks/use-live-query-bridge.ts";

const PUSH_TALLY_KEY = "__clE2eDbChangedPushes";

const QUIESCENCE_TIMEOUT_MS = 60_000;

export async function recordDbChangedPushes(page: Page): Promise<void> {
  await page.evaluate((key) => {
    if (Reflect.get(globalThis, key) !== undefined) {
      return;
    }
    Reflect.set(globalThis, key, 0);
    const api = Reflect.get(globalThis, "desktopApi") as
      | { onDbChanged?: (listener: () => void) => unknown }
      | undefined;
    api?.onDbChanged?.(() => {
      Reflect.set(
        globalThis,
        key,
        (Reflect.get(globalThis, key) as number) + 1
      );
    });
  }, PUSH_TALLY_KEY);
}

export async function waitForLiveBridgeQuiescence(page: Page): Promise<void> {
  let previous = -1;
  await expect
    .poll(
      async () => {
        const current = await dbChangedPushCount(page);
        const quiet = current === previous;
        previous = current;
        return quiet;
      },
      {
        intervals: [LIVE_BRIDGE_INVALIDATION_THROTTLE_MS],
        timeout: QUIESCENCE_TIMEOUT_MS,
      }
    )
    .toBe(true);
}

function dbChangedPushCount(page: Page): Promise<number> {
  return page.evaluate((key) => {
    const tally = Reflect.get(globalThis, key);
    if (typeof tally !== "number") {
      throw new Error(
        "the desktop:db:changed tally is missing — call recordDbChangedPushes first"
      );
    }
    return tally;
  }, PUSH_TALLY_KEY);
}
