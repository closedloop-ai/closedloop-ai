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
const WITHHELD_TAB_NAME = "Withheld";
const NOT_SCANNED_TEXT = /No OpenCode store has reported yet/;
const COMPLETE_CLAIM_TEXT = /No subagent sessions are currently withheld/;
const WITHHELD_REGION_NAME = /Withheld OpenCode Subagents/;

test.describe("Diagnostics withheld tab (ISS-5266)", () => {
  test("is reachable behind its Labs flag and reports an unscanned store as unknown", async () => {
    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-withheld-claude-")
    );
    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-withheld-codex-")
    );
    let cleanup: (() => Promise<void>) | undefined;

    try {
      const launched = await launchDesktopApp({
        env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
        userDataPrefix: "desktop-withheld-on-e2e-",
        beforeLaunch: (userDataDir) => {
          seedDesktopFeatureFlags(userDataDir, {
            [DESKTOP_OPENCODE_WITHHELD_DIAGNOSTICS_FEATURE_FLAG_KEY]: true,
          });
        },
      });
      cleanup = launched.cleanup;
      const { page, pageErrors } = launched;

      await gotoNav(page, "diagnostics");
      await expect(
        page.getByRole("heading", { name: DIAGNOSTICS_HEADING })
      ).toBeVisible({ timeout: 20_000 });

      const withheldTab = page.getByRole("tab", { name: WITHHELD_TAB_NAME });
      await expect(withheldTab).toBeVisible({ timeout: 20_000 });
      await withheldTab.click();

      const region = page.getByRole("region", {
        name: WITHHELD_REGION_NAME,
      });
      await expect(region).toBeVisible({ timeout: 20_000 });

      await expect(region).toContainText(NOT_SCANNED_TEXT, { timeout: 20_000 });
      await expect(region).not.toContainText(COMPLETE_CLAIM_TEXT);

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
      path.join(os.tmpdir(), "desktop-withheld-off-claude-")
    );
    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-withheld-off-codex-")
    );
    let cleanup: (() => Promise<void>) | undefined;

    try {
      const launched = await launchDesktopApp({
        env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
        userDataPrefix: "desktop-withheld-off-e2e-",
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
        page.getByRole("tab", { name: WITHHELD_TAB_NAME })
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

const DESKTOP_OPENCODE_WITHHELD_DIAGNOSTICS_FEATURE_FLAG_KEY =
  "opencode-withheld-diagnostics";
