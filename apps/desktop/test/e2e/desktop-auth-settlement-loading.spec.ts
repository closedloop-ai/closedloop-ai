import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { WORKSPACE_MENU_TRIGGER_LABEL } from "@repo/api/src/types/workspace-menu.ts";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import { createAuthenticatedDesktopSessionRecord } from "./helpers/branch-details-authenticated-cloud";
import { gotoHash, seedDesktopSettings } from "./helpers/desktop-app";

const SPEC_TIMEOUT_MS = 180_000;
const STEP_BUDGET_MS = 30_000;
const HEADER_REGION = '[data-sidebar="header"]';

const UNPARSEABLE_API_ORIGIN = "closedloop";

const PENDING_TRIGGER_WORD = "Loading";
const ERROR_TRIGGER_WORD = "Account unavailable";

test("a restore that cannot resolve its origin settles the workspace menu instead of stranding Loading", async () => {
  test.setTimeout(SPEC_TIMEOUT_MS);
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-auth-settlement-e2e-")
  );
  try {
    const { page, cleanup } = await launchAuthenticatedDesktopApp({
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      beforeLaunch: (launchUserDataDir) => {
        seedDesktopSettings(launchUserDataDir, {
          apiOrigin: UNPARSEABLE_API_ORIGIN,
          cloudConnectionEnabled: true,
        });
      },
      userDataDir,
    });
    try {
      await gotoHash(page, "/dashboard");

      const trigger = page
        .locator(HEADER_REGION)
        .getByRole("button", { name: WORKSPACE_MENU_TRIGGER_LABEL });
      await expect(trigger).toBeVisible({ timeout: STEP_BUDGET_MS });

      await expect(trigger).toContainText(ERROR_TRIGGER_WORD, {
        timeout: STEP_BUDGET_MS,
      });
      await expect(trigger).not.toContainText(PENDING_TRIGGER_WORD);
    } finally {
      await cleanup();
    }
  } finally {
    fs.rmSync(userDataDir, { force: true, recursive: true });
  }
});
