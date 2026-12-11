import { expect, test } from "@playwright/test";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import { createAuthenticatedDesktopSessionRecord } from "./helpers/branch-details-authenticated-cloud";
import { drainedCloudReadReadiness } from "./helpers/desktop-app";
import {
  currentUser,
  projectCloudRoutes,
  projectPath,
} from "./helpers/projects-parity-cloud";
import {
  cleanupSeededSessionsDirs,
  makeSeededSessionsDirs,
} from "./helpers/seeded-sessions-list";
import {
  seedCloudSessionDetailProfile,
  startAuthenticatedSessionDetailCloudServer,
} from "./helpers/session-detail-authenticated-cloud";

const OWNER_CHIP = `Owner: ${currentUser.firstName} ${currentUser.lastName}`;
const REMOVE_OWNER_CHIP = `Remove ${OWNER_CHIP} filter`;

test("ISS-15210 Desktop Project Detail keeps the Owner chip's name after switching from All Artifacts to PRDs", async () => {
  test.setTimeout(180_000);
  const fixture = projectCloudRoutes({ ownedIssue: true });
  const server = await startAuthenticatedSessionDetailCloudServer({
    extraRoutes: fixture.route,
  });
  const dirs = makeSeededSessionsDirs("project-owner-chip-tab-switch");
  try {
    const { page, cleanup } = await launchAuthenticatedDesktopApp({
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      cloudReadReadiness: drainedCloudReadReadiness(),
      beforeLaunch: (profile) =>
        seedCloudSessionDetailProfile(profile, server.origin),
      userDataDir: dirs.userDataDir,
      harnessHomesRoot: dirs.harnessHomesRoot,
      env: {
        CLAUDE_HOME: dirs.claudeHome,
        CODEX_HOME: dirs.codexHome,
        CLOSEDLOOP_API_KEY: "",
        CL_AUTH_API_ORIGIN: server.origin,
        SYMPHONY_API_KEY: "",
      },
    });
    try {
      const inviteDismiss = page.getByRole("button", { name: "Maybe later" });
      if (await inviteDismiss.isVisible()) {
        await inviteDismiss.click();
      }
      await page.evaluate((href) => {
        globalThis.location.hash = href;
      }, `${projectPath}?tab=all&group=none&owners=${currentUser.id}`);

      const removeOwner = page.getByRole("button", {
        name: REMOVE_OWNER_CHIP,
      });
      await expect(removeOwner).toBeVisible({ timeout: 30_000 });

      await page
        .getByRole("radiogroup", { name: "Filter by artifact type" })
        .getByRole("radio", { name: "PRDs", exact: true })
        .click();

      await expect
        .poll(() => page.evaluate(() => globalThis.location.hash))
        .toContain("tab=documents");
      await expect(removeOwner).toBeVisible();
      await expect(page.getByText(OWNER_CHIP, { exact: true })).toBeVisible();
      await expect(page.getByText(currentUser.id)).toHaveCount(0);
      await page.screenshot({
        path: test.info().outputPath("prds-owner-chip.png"),
      });
    } finally {
      await cleanup();
    }
  } finally {
    await server.close();
    cleanupSeededSessionsDirs(dirs);
  }
});
