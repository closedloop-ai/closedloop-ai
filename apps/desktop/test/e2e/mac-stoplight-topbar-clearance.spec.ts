import {
  type ElectronApplication,
  expect,
  type Page,
  test,
} from "@playwright/test";
import { setBrowserWindowContentSize } from "./helpers/browser-window-size";
import { gotoHash, launchDesktopApp } from "./helpers/desktop-app";

const SESSIONS_HASH = "#/sessions";
const DEFAULT_SIZE = { height: 900, width: 1280 };
const NARROW_SIZE = { height: 650, width: 700 };
const STOPLIGHT_CLUSTER_WIDTH = 52;
const SIDEBAR_TOGGLE_NAME = /(Collapse|Expand) sidebar/;

test("[ISS-14201] the top bar clears the macOS stoplights at default and narrow sizes", async () => {
  test.setTimeout(120_000);
  const { app, page, pageErrors, cleanup } = await launchDesktopApp({});
  try {
    await gotoHash(page, SESSIONS_HASH);
    const clearance =
      process.platform === "darwin" ? await stoplightClearance(app) : 0;

    await setBrowserWindowContentSize(app, DEFAULT_SIZE);
    await expectToggleClear(page, clearance);
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await expectToggleClear(page, clearance);
    await page.getByRole("button", { name: "Expand sidebar" }).click();

    await setBrowserWindowContentSize(app, NARROW_SIZE);
    await expectToggleClear(page, clearance);

    expect(pageErrors).toEqual([]);
  } finally {
    await cleanup();
  }
});

async function expectToggleClear(page: Page, clearance: number) {
  const toggle = page
    .locator("header")
    .first()
    .getByRole("button", { name: SIDEBAR_TOGGLE_NAME });
  await expect(toggle).toBeVisible();
  await expect
    .poll(async () => (await toggle.boundingBox())?.x ?? -1)
    .toBeGreaterThanOrEqual(clearance);
}

async function stoplightClearance(app: ElectronApplication): Promise<number> {
  const stoplightLeft = await app.evaluate(({ BrowserWindow }) => {
    const [window] = BrowserWindow.getAllWindows();
    return window ? (window.getWindowButtonPosition()?.x ?? null) : null;
  });
  if (stoplightLeft === null) {
    throw new Error("No macOS window button position was reported");
  }
  return stoplightLeft + STOPLIGHT_CLUSTER_WIDTH;
}
