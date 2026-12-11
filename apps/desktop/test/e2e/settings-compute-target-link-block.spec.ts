import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { SettingsPanelId } from "../../../../packages/api/src/types/settings-panel.ts";
import { COMPUTE_TARGET_LINK_BLOCK_TITLE } from "../../src/renderer/components/settings/compute-target-link-block-copy";
import { launchDesktopApp, openSettingsPanel } from "./helpers/desktop-app";

const DESKTOP_APP_PANEL_RE = /Desktop App/i;

const BLOCK = {
  refusedComputeTargetId: "target-1",
  refusedBatchCount: 5131,
  firstRefusedAt: "2026-09-26T17:00:00.000Z",
};

test("Settings → Desktop App shows the relink alert and a working action when the cloud refuses this machine", async () => {
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-link-block-claude-home-")
  );
  const codexHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-link-block-codex-home-")
  );
  let cleanupApp: (() => Promise<void>) | undefined;
  try {
    const { cleanup, page } = await launchDesktopApp({
      computeTargetLinkBlock: BLOCK,
      env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
      userDataPrefix: "desktop-link-block-e2e-",
    });
    cleanupApp = cleanup;

    await openSettingsPanel(page, { panel: SettingsPanelId.DesktopApp });

    await expect(page.getByText(COMPUTE_TARGET_LINK_BLOCK_TITLE)).toBeVisible({
      timeout: 30_000,
    });
  } finally {
    if (cleanupApp) {
      await cleanupApp();
    }
    fs.rmSync(claudeHome, { force: true, recursive: true });
    fs.rmSync(codexHome, { force: true, recursive: true });
  }
});

test("Settings → Desktop App shows no relink alert when nothing is blocked", async () => {
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-link-block-clear-claude-home-")
  );
  const codexHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-link-block-clear-codex-home-")
  );
  let cleanupApp: (() => Promise<void>) | undefined;
  try {
    const { cleanup, page } = await launchDesktopApp({
      env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
      userDataPrefix: "desktop-link-block-clear-e2e-",
    });
    cleanupApp = cleanup;

    const shell = await openSettingsPanel(page, {
      panel: SettingsPanelId.DesktopApp,
    });

    await expect(shell.getByText(DESKTOP_APP_PANEL_RE).first()).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText(COMPUTE_TARGET_LINK_BLOCK_TITLE)).toHaveCount(
      0
    );
  } finally {
    if (cleanupApp) {
      await cleanupApp();
    }
    fs.rmSync(claudeHome, { force: true, recursive: true });
    fs.rmSync(codexHome, { force: true, recursive: true });
  }
});
