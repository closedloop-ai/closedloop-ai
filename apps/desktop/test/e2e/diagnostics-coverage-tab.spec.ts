import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  gotoNav,
  launchDesktopApp,
  seedDesktopFeatureFlags,
} from "./helpers/desktop-app";

const DIAGNOSTICS_HEADING = "Diagnostics";
const COVERAGE_TAB_NAME = "Coverage";
const NOTHING_ROLLED_UP_TEXT = /No session has been rolled up yet/;
const UNAVAILABLE_TEXT = /Coverage unavailable/;

test.describe("Diagnostics coverage tab (ISS-6758)", () => {
  test("is reachable behind its feature flag and reports an empty corpus honestly", async () => {
    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-coverage-claude-")
    );
    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-coverage-codex-")
    );
    let cleanup: (() => Promise<void>) | undefined;

    try {
      const launched = await launchDesktopApp({
        env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
        userDataPrefix: "desktop-coverage-on-e2e-",
        beforeLaunch: (userDataDir) => {
          seedDesktopFeatureFlags(userDataDir, {
            [DESKTOP_ACTIVITY_COVERAGE_DIAGNOSTICS_FEATURE_FLAG_KEY]: true,
          });
        },
      });
      cleanup = launched.cleanup;
      const { page, pageErrors } = launched;

      await gotoNav(page, "diagnostics");
      await expect(
        page.getByRole("heading", { name: DIAGNOSTICS_HEADING })
      ).toBeVisible({ timeout: 20_000 });

      const coverageTab = page.getByRole("tab", { name: COVERAGE_TAB_NAME });
      await expect(coverageTab).toBeVisible({ timeout: 20_000 });
      await coverageTab.click();

      await expect(page.getByText("Sessions counted")).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByText(NOTHING_ROLLED_UP_TEXT)).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByText(UNAVAILABLE_TEXT)).toHaveCount(0);

      expect(pageErrors).toEqual([]);
    } finally {
      try {
        await cleanup?.();
      } finally {
        fs.rmSync(claudeHome, { recursive: true, force: true });
        fs.rmSync(codexHome, { recursive: true, force: true });
      }
    }
  });

  test("is absent when its Labs flag is off, so the gate closes by default", async () => {
    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-coverage-off-claude-")
    );
    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-coverage-off-codex-")
    );
    let cleanup: (() => Promise<void>) | undefined;

    try {
      const launched = await launchDesktopApp({
        env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
        userDataPrefix: "desktop-coverage-off-e2e-",
      });
      cleanup = launched.cleanup;
      const { page, pageErrors } = launched;

      await gotoNav(page, "diagnostics");
      await expect(
        page.getByRole("heading", { name: DIAGNOSTICS_HEADING })
      ).toBeVisible({ timeout: 20_000 });

      await expect(page.getByRole("tab", { name: "Gateway Logs" })).toBeVisible(
        { timeout: 20_000 }
      );
      await expect(
        page.getByRole("tab", { name: COVERAGE_TAB_NAME })
      ).toHaveCount(0);

      expect(pageErrors).toEqual([]);
    } finally {
      try {
        await cleanup?.();
      } finally {
        fs.rmSync(claudeHome, { recursive: true, force: true });
        fs.rmSync(codexHome, { recursive: true, force: true });
      }
    }
  });
});

const DESKTOP_ACTIVITY_COVERAGE_DIAGNOSTICS_FEATURE_FLAG_KEY =
  "activity-coverage-diagnostics";
