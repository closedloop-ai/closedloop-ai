import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AGENTS_NAV_FLAG_KEY } from "@repo/api/src/types/agents-nav-flag.ts";
import { LIST_TOOLBAR_SEARCH_LABEL } from "@repo/app/shared/components/list-toolbar-copy.ts";
import {
  closeServer,
  createAuthenticatedDesktopSessionRecord,
} from "./helpers/branch-details-authenticated-cloud";
import { gotoHash } from "./helpers/desktop-app";
import {
  currentHashRoute,
  launchShellSidebarApp,
  startNavigationCloudServer,
} from "./helpers/shell-navigation-cloud";

const LABS_NAV_FLAG_KEY = "labsNav";

for (const labsEnabled of [false, true]) {
  test(`Agents stays in Artifacts with Labs enabled ${labsEnabled}`, async () => {
    test.setTimeout(180_000);
    const flags = {
      [AGENTS_NAV_FLAG_KEY]: true,
      [LABS_NAV_FLAG_KEY]: labsEnabled,
    };
    const cloud = await startNavigationCloudServer({ featureFlags: flags });
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-agents-artifacts-")
    );
    try {
      const { page, cleanup } = await launchShellSidebarApp({
        apiOrigin: cloud.origin,
        flags,
        profileId: "agents-artifacts",
        profileName: "Agents artifacts",
        sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
        userDataDir,
      });
      try {
        await gotoHash(page, "/dashboard");
        const sidebar = page.locator('[data-slot="sidebar"]');
        const agents = sidebar.getByRole("link", {
          exact: true,
          name: "Agents",
        });
        await expect(agents).toBeVisible({ timeout: 30_000 });
        await expect(agents).toHaveCount(1);
        const labs = sidebar.getByRole("button", { exact: true, name: "Labs" });
        if (labsEnabled) {
          await expect(labs).toHaveAttribute("aria-expanded", "false");
          await labs.click();
          await expect(labs).toHaveAttribute("aria-expanded", "true");
          await labs.click();
          await expect(labs).toHaveAttribute("aria-expanded", "false");
          await expect(agents).toBeVisible();
        } else {
          await expect(labs).toHaveCount(0);
        }
        const artifacts = sidebar.getByRole("button", {
          exact: true,
          name: "Artifacts",
        });
        await artifacts.click();
        await expect(artifacts).toHaveAttribute("aria-expanded", "false");
        await expect(agents).toBeHidden();
        await artifacts.click();
        await expect(agents).toBeVisible();
        await expect(agents).toHaveAttribute("href", "#/agents");
        await agents.click();
        await expect.poll(() => currentHashRoute(page)).toBe("/agents");
        await expect(
          page.getByRole("textbox", { name: LIST_TOOLBAR_SEARCH_LABEL })
        ).toBeVisible();
      } finally {
        await cleanup();
      }
    } finally {
      await closeServer(cloud.server);
      fs.rmSync(userDataDir, { force: true, recursive: true });
    }
  });
}
