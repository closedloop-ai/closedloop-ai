import { type ElectronApplication, expect } from "@playwright/test";

export const MOUNT_TIMEOUT_MS = 30_000;

export const STRIP_SELECTOR = '[style*="--summary-card-min"]';
export const CARD_SELECTOR = '[data-slot="card"]';
export const CARD_TITLE_SELECTOR = '[data-slot="card-title"]';
export const CARD_DESCRIPTION_SELECTOR = '[data-slot="card-description"]';

export async function expectFreshWindowBounds(
  app: ElectronApplication,
  expected: { height: number; width: number }
): Promise<void> {
  const launched = await app.evaluate(({ BrowserWindow }) => {
    const [window] = BrowserWindow.getAllWindows();
    if (!window) {
      return null;
    }
    const { height, width } = window.getBounds();
    return { height, width };
  });
  expect(
    launched,
    "no BrowserWindow was open to read the launch geometry from"
  ).not.toBeNull();
  expect(
    launched,
    "the app did not open at DEFAULT_WINDOW_WIDTH x DEFAULT_WINDOW_HEIGHT"
  ).toEqual(expected);
}
