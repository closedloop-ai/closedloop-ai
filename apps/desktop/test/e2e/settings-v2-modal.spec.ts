import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import {
  SETTINGS_PANEL_LABEL,
  SettingsPanelId,
} from "@repo/api/src/types/settings-panel.ts";
import {
  WORKSPACE_MENU_ENTRY_LABEL,
  WORKSPACE_MENU_TRIGGER_LABEL,
  WorkspaceMenuEntryId,
} from "@repo/api/src/types/workspace-menu.ts";
import {
  activeNavPanel,
  breadcrumbNav,
  gotoHash,
  gotoNavSettled,
  launchDesktopApp,
} from "./helpers/desktop-app";

const STEP_BUDGET_MS = 30_000;
const SPEC_TIMEOUT_MS = 300_000;
const SIDEBAR_TOGGLE_LABELS = /^(Expand|Collapse) sidebar$/;
const SHELL_TEST_ID = "settings-shell";
const SETTINGS_HASH = "#/settings";
const DASHBOARD_HASH = "#/dashboard";
const DASHBOARD_NAV_ID = "dashboard";
const DASHBOARD_CRUMB = "Dashboard";
const SESSIONS_NAV_ID = "sessions";
const SESSIONS_HASH = "#/sessions";
const HEADER_REGION = '[data-sidebar="header"]';
const FOOTER_REGION = '[data-sidebar="footer"]';

function shell(page: Page) {
  return page.getByTestId(SHELL_TEST_ID);
}

function menuTrigger(page: Page, region: string) {
  return page
    .locator(region)
    .getByRole("button", { name: WORKSPACE_MENU_TRIGGER_LABEL });
}

test.describe("settings v2 modal (desktop)", () => {
  test("the sidebar header carries the workspace menu with the desktop guest set, Settings opens the modal over Dashboard on Connected Devices, and Escape returns to Dashboard", async () => {
    test.setTimeout(SPEC_TIMEOUT_MS);

    const userDataDir = await seedOnboardedProfile("desktop-settings-v2-e2e-");
    try {
      const launched = await launchDesktopApp({
        keepUserDataDir: true,
        userDataDir,
      });
      try {
        const { page } = launched;
        await expectLanding(page);

        const trigger = menuTrigger(page, HEADER_REGION);
        await expect(trigger).toBeVisible({ timeout: STEP_BUDGET_MS });
        await expect(menuTrigger(page, FOOTER_REGION)).toHaveCount(0);

        await trigger.click();
        const menu = page.getByRole("menu");
        await expect(menu).toBeVisible();
        for (const entry of [
          WorkspaceMenuEntryId.CreateAccount,
          WorkspaceMenuEntryId.Settings,
          WorkspaceMenuEntryId.Diagnostics,
        ]) {
          await expect(
            menu.getByRole("menuitem", {
              exact: true,
              name: WORKSPACE_MENU_ENTRY_LABEL[entry],
            })
          ).toBeVisible();
        }
        for (const entry of [
          WorkspaceMenuEntryId.Members,
          WorkspaceMenuEntryId.SwitchWorkspace,
          WorkspaceMenuEntryId.CreateWorkspace,
          WorkspaceMenuEntryId.DownloadDesktop,
        ]) {
          await expect(
            menu.getByText(WORKSPACE_MENU_ENTRY_LABEL[entry])
          ).toHaveCount(0);
        }

        await menu
          .getByRole("menuitem", {
            exact: true,
            name: WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Settings],
          })
          .click();

        await expect
          .poll(() => page.evaluate(() => window.location.hash), {
            timeout: STEP_BUDGET_MS,
          })
          .toBe(SETTINGS_HASH);
        await expect(shell(page)).toBeVisible({ timeout: STEP_BUDGET_MS });
        const connectedDevices =
          SETTINGS_PANEL_LABEL[SettingsPanelId.ConnectedDevices];
        await expect(
          shell(page)
            .getByRole("navigation", { name: "Settings" })
            .getByText(connectedDevices, { exact: true })
        ).toBeVisible({ timeout: STEP_BUDGET_MS });
        await expect(
          shell(page).getByRole("heading", {
            level: 2,
            name: new RegExp(connectedDevices),
          })
        ).toBeVisible({ timeout: STEP_BUDGET_MS });
        await expect(activeNavPanel(page, DASHBOARD_NAV_ID)).toBeAttached();
        await expect(page.locator('[data-nav-panel="settings"]')).toHaveCount(
          0
        );

        await page.keyboard.press("Escape");

        await expect
          .poll(() => page.evaluate(() => window.location.hash), {
            timeout: STEP_BUDGET_MS,
          })
          .toBe(DASHBOARD_HASH);
        await expect(shell(page)).toHaveCount(0);
        await expect(activeNavPanel(page, DASHBOARD_NAV_ID)).toBeVisible();
        expect(launched.pageErrors).toEqual([]);
      } finally {
        await launched.cleanup();
      }
    } finally {
      fs.rmSync(userDataDir, { force: true, recursive: true });
    }
  });

  test("ISS-13146: the page under Settings leaves the accessibility tree while the modal is open and returns after Escape", async () => {
    test.setTimeout(SPEC_TIMEOUT_MS);

    const userDataDir = await seedOnboardedProfile("desktop-settings-v2-a11y-");
    try {
      const launched = await launchDesktopApp({
        keepUserDataDir: true,
        userDataDir,
      });
      try {
        const { page } = launched;
        await expectLanding(page);

        const sessions = await gotoNavSettled(
          page,
          SESSIONS_NAV_ID,
          STEP_BUDGET_MS
        );
        const backgroundStatus = sessions.getByRole("status");
        await expect(backgroundStatus).not.toHaveCount(0, {
          timeout: STEP_BUDGET_MS,
        });

        await gotoHash(page, "/settings");
        await expect(shell(page)).toBeVisible({ timeout: STEP_BUDGET_MS });
        await expect(sessions).toBeAttached();
        await expect(backgroundStatus).toHaveCount(0, {
          timeout: STEP_BUDGET_MS,
        });

        await page.keyboard.press("Escape");

        await expect
          .poll(() => page.evaluate(() => window.location.hash), {
            timeout: STEP_BUDGET_MS,
          })
          .toBe(SESSIONS_HASH);
        await expect(shell(page)).toHaveCount(0);
        await expect(backgroundStatus).not.toHaveCount(0, {
          timeout: STEP_BUDGET_MS,
        });
        expect(launched.pageErrors).toEqual([]);
      } finally {
        await launched.cleanup();
      }
    } finally {
      fs.rmSync(userDataDir, { force: true, recursive: true });
    }
  });
});

async function seedOnboardedProfile(prefix: string): Promise<string> {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const launched = await launchDesktopApp({
    keepUserDataDir: true,
    userDataDir,
  });
  try {
    await expect(
      launched.page.getByRole("button", { name: SIDEBAR_TOGGLE_LABELS })
    ).toBeVisible({ timeout: STEP_BUDGET_MS });
    return userDataDir;
  } catch (error) {
    fs.rmSync(userDataDir, { force: true, recursive: true });
    throw error;
  } finally {
    await launched.cleanup();
  }
}

async function expectLanding(page: Page): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => window.location.hash), {
      timeout: STEP_BUDGET_MS,
    })
    .toBe(DASHBOARD_HASH);
  await expect(
    breadcrumbNav(page).getByText(DASHBOARD_CRUMB, { exact: true })
  ).toBeVisible({ timeout: STEP_BUDGET_MS });
  await expect(activeNavPanel(page, DASHBOARD_NAV_ID)).toBeVisible({
    timeout: STEP_BUDGET_MS,
  });
}
