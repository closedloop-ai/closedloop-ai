import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import axe from "axe-core";
import { WCAG_AA_TAGS } from "../../../../packages/app/test/a11y/axe.ts";
import type { CloudReadReadinessSnapshot } from "../../src/shared/cloud-read-readiness-contract.js";
import { identifiedCloudSyncProgress } from "./helpers/cloud-sync-progress-fixture";
import {
  drainedCloudReadReadiness,
  gotoHash,
  gotoNav,
  launchDesktopApp,
  outstandingCloudReadReadiness,
  SETTINGS_SHELL_TEST_ID,
} from "./helpers/desktop-app";

const SETTINGS_SHELL_TIMEOUT_MS = 30_000;

declare global {
  // biome-ignore lint/style/useConsistentTypeDefinitions: Window augmentation types the axe runtime injected into Electron.
  interface Window {
    axe: typeof axe;
  }
}

test.describe("Settings gateway health", () => {
  test("opens Settings from the bottom-left account menu", async () => {
    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-account-menu-settings-codex-home-")
    );
    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-account-menu-settings-claude-home-")
    );
    let cleanupApp: (() => Promise<void>) | undefined;
    let cleanupError: unknown;

    try {
      const { cleanup, page, pageErrors } = await launchDesktopApp({
        env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
        userDataPrefix: "desktop-account-menu-settings-e2e-",
      });
      cleanupApp = cleanup;

      await gotoNav(page, "sessions");
      await expect(page.getByTestId(SETTINGS_SHELL_TEST_ID)).toHaveCount(0);

      await page.getByRole("button", { name: "Open account menu" }).click();
      await page
        .getByRole("menuitem", { name: "Settings", exact: true })
        .click();

      await expect(page.getByTestId(SETTINGS_SHELL_TEST_ID)).toBeVisible({
        timeout: SETTINGS_SHELL_TIMEOUT_MS,
      });
      expect(pageErrors).toEqual([]);
    } finally {
      if (cleanupApp) {
        try {
          await cleanupApp();
        } catch (error) {
          cleanupError = error;
        }
      }
      fs.rmSync(codexHome, { force: true, recursive: true });
      fs.rmSync(claudeHome, { force: true, recursive: true });
    }
    expect(fs.existsSync(codexHome)).toBe(false);
    expect(fs.existsSync(claudeHome)).toBe(false);
    expect(cleanupError).toBeUndefined();
  });
});

test.describe("Settings Desktop App gateway health", () => {
  const DESKTOP_APP_HEADING = "Desktop App";
  const CONNECTION_STATUS_HEADING = "Connection Status";
  const LAUNCHED_CELL_TIMEOUT_MS = 30_000;

  const GATEWAY_ROLLUP_STATES = [
    {
      detail: "The local gateway is reachable and healthy.",
      label: "Connected",
    },
    {
      detail: "The local gateway is reachable but not reporting healthy.",
      label: "Needs Attention",
    },
    { detail: "The local gateway server is not reachable.", label: "Offline" },
  ];

  function statusCellValue(shell: Locator, label: string): Locator {
    return shell
      .getByText(label, { exact: true })
      .locator("xpath=./following-sibling::p[1]");
  }

  async function openDesktopAppPanel(
    readiness: CloudReadReadinessSnapshot,
    userDataPrefix: string
  ): Promise<{
    cleanup: () => Promise<void>;
    page: Page;
    pageErrors: Error[];
    shell: Locator;
  }> {
    const { cleanup, page, pageErrors } = await launchDesktopApp({
      cloudReadReadiness: readiness,
      cloudSyncProgress: identifiedCloudSyncProgress(),
      userDataPrefix,
    });
    try {
      await gotoHash(page, "/settings?panel=desktop-app");
      const shell = page.getByTestId(SETTINGS_SHELL_TEST_ID);
      await expect(shell).toBeVisible({ timeout: LAUNCHED_CELL_TIMEOUT_MS });
      await expect(
        shell.getByRole("heading", { name: DESKTOP_APP_HEADING })
      ).toBeVisible({ timeout: LAUNCHED_CELL_TIMEOUT_MS });
      return { cleanup, page, pageErrors, shell };
    } catch (error) {
      await cleanup();
      throw error;
    }
  }

  test("carries Connection Status, the gateway rollup and a backlogged History Sync cell", async () => {
    test.setTimeout(120_000);
    const { cleanup, page, pageErrors, shell } = await openDesktopAppPanel(
      outstandingCloudReadReadiness(),
      "desktop-app-panel-gateway-rollup-"
    );
    try {
      await expect(
        shell.getByText(CONNECTION_STATUS_HEADING, { exact: true })
      ).toBeVisible({ timeout: LAUNCHED_CELL_TIMEOUT_MS });

      const gatewayCell = statusCellValue(shell, "Gateway");
      await expect(gatewayCell).toBeVisible({
        timeout: LAUNCHED_CELL_TIMEOUT_MS,
      });
      expect(GATEWAY_ROLLUP_STATES).toContainEqual({
        detail: await gatewayCell.getAttribute("title"),
        label: (await gatewayCell.textContent())?.trim(),
      });

      const historySyncCell = statusCellValue(shell, "History Sync");
      await expect(historySyncCell).toHaveText("Syncing (2,985 left)", {
        timeout: LAUNCHED_CELL_TIMEOUT_MS,
      });
      const detail = await historySyncCell.getAttribute("title");
      expect(detail).toContain("2,985 items still to upload");
      expect(detail).toContain("1 item could not be uploaded");
      await page.evaluate((source) => {
        Function(source)();
      }, axe.source);
      const nativePanel = shell.getByRole("region", {
        name: DESKTOP_APP_HEADING,
        exact: true,
      });
      const axeResults = await nativePanel.evaluate(
        (panel, tags) =>
          window.axe.run(panel, {
            resultTypes: ["violations"],
            runOnly: { type: "tag", values: [...tags] },
          }),
        WCAG_AA_TAGS
      );
      expect(
        axeResults.violations.filter(
          (violation) => violation.impact === "critical"
        )
      ).toEqual([]);
      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  });

  test("reads Up to date on the same cell when every lane is drained", async () => {
    test.setTimeout(120_000);
    const { cleanup, pageErrors, shell } = await openDesktopAppPanel(
      drainedCloudReadReadiness(),
      "desktop-app-panel-history-sync-drained-"
    );
    try {
      const historySyncCell = statusCellValue(shell, "History Sync");
      await expect(historySyncCell).toHaveText("Up to date", {
        timeout: LAUNCHED_CELL_TIMEOUT_MS,
      });
      await expect(historySyncCell).toHaveAttribute(
        "title",
        "Your history is synced to your workspace"
      );
      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  });
});
