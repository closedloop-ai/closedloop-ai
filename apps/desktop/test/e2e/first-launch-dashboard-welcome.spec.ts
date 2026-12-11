import { expect, type Page, test } from "@playwright/test";
import { DESKTOP_WELCOME_CTA_LABEL } from "@repo/app/onboarding/components/guided-onboarding-welcome-copy.ts";
import {
  DASHBOARD_FLAG_SET,
  dashboardOnboardedStorageKey,
} from "../../src/renderer/components/dashboard/dashboard-storage-keys";
import { activeNavPanel, launchDesktopApp } from "./helpers/desktop-app";

const WELCOME_HEADING = "Discover how you (and your team) build with AI.";
const SESSION_DISCOVERY_EYEBROW = "Session discovery";
const ACCOUNT_MENU_TRIGGER = "Open account menu";
const GUEST_ACCOUNT_LABEL = "Guest";
const DASHBOARD_NAV_ID = "dashboard";
const DASHBOARD_HASH = "#/dashboard";
const STEP_BUDGET_MS = 30_000;

test("ISS-10855: a clean first launch opens on the Dashboard with the welcome modal over it", async () => {
  test.setTimeout(180_000);

  const launched = await launchDesktopApp({
    keepFirstRunState: true,
    userDataPrefix: "desktop-iss10855-first-",
  });

  try {
    const { page } = launched;
    const welcome = page.getByRole("dialog", { name: WELCOME_HEADING });
    await expect(welcome).toBeVisible({ timeout: STEP_BUDGET_MS });
    await expect(
      welcome.getByRole("button", { name: DESKTOP_WELCOME_CTA_LABEL })
    ).toBeVisible();

    await expectHash(page, DASHBOARD_HASH);
    await expect(page.locator("main")).toBeAttached();
    await expect(activeNavPanel(page, DASHBOARD_NAV_ID)).toBeAttached();

    await welcome
      .getByRole("button", { name: DESKTOP_WELCOME_CTA_LABEL })
      .click();
    await expect(page.getByText(SESSION_DISCOVERY_EYEBROW)).toBeVisible({
      timeout: STEP_BUDGET_MS,
    });
    expect(launched.pageErrors).toEqual([]);
  } finally {
    await launched.cleanup();
  }
});

test("ISS-10855: a returning install opens on the Dashboard with no welcome modal", async () => {
  test.setTimeout(180_000);

  const launched = await launchDesktopApp({
    keepFirstRunState: true,
    userDataPrefix: "desktop-iss10855-returning-",
  });

  try {
    const { app, page } = launched;
    await page.evaluate(
      ([key, value]) => {
        localStorage.setItem(key, value);
      },
      [dashboardOnboardedStorageKey, DASHBOARD_FLAG_SET] as const
    );
    await Promise.all([
      page.waitForEvent("domcontentloaded", { timeout: STEP_BUDGET_MS }),
      app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0]?.webContents.reload();
      }),
    ]);
    await expectHash(page, DASHBOARD_HASH);
    await expect(activeNavPanel(page, DASHBOARD_NAV_ID)).toBeVisible({
      timeout: STEP_BUDGET_MS,
    });
    await expect(
      page.getByRole("button", {
        includeHidden: true,
        name: ACCOUNT_MENU_TRIGGER,
      })
    ).toContainText(GUEST_ACCOUNT_LABEL, { timeout: STEP_BUDGET_MS });
    await expect(
      page.getByRole("dialog", { includeHidden: true, name: WELCOME_HEADING })
    ).toHaveCount(0);
    expect(launched.pageErrors).toEqual([]);
  } finally {
    await launched.cleanup();
  }
});

async function expectHash(page: Page, hash: string): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => window.location.hash), {
      timeout: STEP_BUDGET_MS,
    })
    .toBe(hash);
}
