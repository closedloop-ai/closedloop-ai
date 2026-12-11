import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  WORKSPACE_MENU_ENTRY_LABEL,
  WorkspaceMenuEntryId,
} from "@repo/api/src/types/workspace-menu.ts";
import { GETTING_STARTED_CARD_LABEL } from "@repo/app/onboarding/components/getting-started-card-shell.tsx";
import {
  dashboardOnboardedStorageKey,
  dashboardTourSeenStorageKey,
} from "../../src/renderer/components/dashboard/dashboard-storage-keys";
import { DASHBOARD_HEADING } from "./helpers/dashboard-header-copy";
import { gotoNav, launchDesktopApp } from "./helpers/desktop-app";

const ACCOUNT_MENU_TRIGGER = "Open account menu";
const SIGN_UP_BUTTON =
  WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.CreateAccount];
const STEP_BUDGET_MS = 30_000;

test("ISS-5112: a guest keeps Settings and Diagnostics reachable from the footer menu", async () => {
  test.setTimeout(240_000);

  const homes = createHarnessHomes();
  const userDataDir = await seedOnboardedProfile(
    "desktop-guest-chrome-nav-",
    homes.env
  );
  const launched = await launchDesktopApp({
    userDataDir,
    env: homes.env,
  });

  try {
    await gotoNav(launched.page, "dashboard");
    await expect(
      launched.page.getByRole("heading", {
        exact: true,
        level: 1,
        name: DASHBOARD_HEADING,
      })
    ).toBeVisible({ timeout: STEP_BUDGET_MS });

    const gettingStarted = launched.page.getByRole("region", {
      name: GETTING_STARTED_CARD_LABEL,
    });
    await expect(
      gettingStarted.getByRole("button", { name: SIGN_UP_BUTTON })
    ).toBeVisible({ timeout: STEP_BUDGET_MS });

    const trigger = launched.page.getByRole("button", {
      name: ACCOUNT_MENU_TRIGGER,
    });
    await expect(trigger).toContainText("Guest", { timeout: STEP_BUDGET_MS });

    await trigger.click();
    const menu = launched.page.getByRole("menu");
    await expect(
      menu.getByRole("menuitem", { name: SIGN_UP_BUTTON })
    ).toBeVisible({ timeout: STEP_BUDGET_MS });
    await expect(
      menu.getByRole("menuitem", { name: "Diagnostics" })
    ).toBeVisible();

    await menu.getByRole("menuitem", { name: "Settings" }).click();
    await expect(
      launched.page.getByRole("heading", { name: "Settings" })
    ).toBeVisible({ timeout: STEP_BUDGET_MS });
  } finally {
    await launched.cleanup();
    removeDirs([userDataDir, ...homes.dirs]);
  }
});

function createHarnessHomes(): {
  env: Record<string, string>;
  dirs: string[];
} {
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-guest-chrome-claude-")
  );
  const codexHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-guest-chrome-codex-")
  );
  return {
    env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
    dirs: [claudeHome, codexHome],
  };
}

function removeDirs(dirs: string[]): void {
  for (const dir of dirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function seedOnboardedProfile(
  prefix: string,
  env: Record<string, string>
): Promise<string> {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const first = await launchDesktopApp({
    userDataDir,
    keepUserDataDir: true,
    env,
  });
  try {
    await gotoNav(first.page, "dashboard");
    await first.page.evaluate(
      ([onboardedKey, tourSeenKey]) => {
        localStorage.setItem(onboardedKey, "1");
        localStorage.setItem(tourSeenKey, "1");
      },
      [dashboardOnboardedStorageKey, dashboardTourSeenStorageKey]
    );
  } finally {
    await first.cleanup();
  }
  return userDataDir;
}
