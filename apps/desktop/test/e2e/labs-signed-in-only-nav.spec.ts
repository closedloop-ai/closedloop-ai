import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { closeServer } from "./helpers/branch-details-authenticated-cloud";
import {
  gotoHash,
  launchDesktopApp,
  seedDesktopFeatureFlags,
} from "./helpers/desktop-app";
import {
  launchShellSidebarApp,
  seedShellSidebarSession,
  startNavigationCloudServer,
} from "./helpers/shell-navigation-cloud";

const LABS_NAV_FLAG_KEY = "labsNav";

const ISSUES_LABEL = "Issues";
const INSIGHTS_LABEL = "Insights";
const ADD_ISSUE_LABEL = "Add issue";
const SPEC_TIMEOUT_MS = 180_000;
const NAV_READY_TIMEOUT_MS = 30_000;

const FLAGS: Record<string, boolean> = {
  [LABS_NAV_FLAG_KEY]: true,
};

function sidebarRow(page: Page, label: string) {
  return page
    .locator('[data-slot="sidebar"]')
    .getByText(label, { exact: true });
}

async function openLabs(page: Page): Promise<void> {
  await gotoHash(page, "/dashboard");
  const labs = page.getByRole("button", { name: "Labs", exact: true });
  await expect(labs).toBeVisible({ timeout: NAV_READY_TIMEOUT_MS });
  await labs.click();
  await expect(sidebarRow(page, INSIGHTS_LABEL)).toBeVisible();
}

test("hides Labs Issues while signed out", async () => {
  test.setTimeout(SPEC_TIMEOUT_MS);
  const { page, pageErrors, cleanup } = await launchDesktopApp({
    userDataPrefix: "desktop-labs-signed-out-nav-",
    beforeLaunch: (userDataDir) => seedDesktopFeatureFlags(userDataDir, FLAGS),
  });
  try {
    await openLabs(page);
    await expect(sidebarRow(page, ISSUES_LABEL)).toHaveCount(0);
    await gotoHash(page, "/issues");
    await expect(
      page.getByRole("button", { name: ADD_ISSUE_LABEL, exact: true })
    ).toBeVisible({ timeout: NAV_READY_TIMEOUT_MS });
    expect(pageErrors).toEqual([]);
  } finally {
    await cleanup();
  }
});

test("shows Labs Issues while signed in", async () => {
  test.setTimeout(SPEC_TIMEOUT_MS);
  const server = await startNavigationCloudServer({ featureFlags: FLAGS });
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-labs-signed-in-nav-")
  );
  try {
    await seedShellSidebarSession(userDataDir);
    const { page, pageErrors, cleanup } = await launchShellSidebarApp({
      apiOrigin: server.origin,
      flags: FLAGS,
      profileId: "labs-signed-in-only-nav",
      profileName: "Labs signed-in-only nav",
      userDataDir,
    });
    try {
      await openLabs(page);
      await expect(sidebarRow(page, ISSUES_LABEL)).toBeVisible();
      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  } finally {
    await closeServer(server.server);
    fs.rmSync(userDataDir, { force: true, recursive: true });
  }
});
