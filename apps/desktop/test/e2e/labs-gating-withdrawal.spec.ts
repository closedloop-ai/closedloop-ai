import { expect, type Page, test } from "@playwright/test";
import {
  gotoHash,
  gotoNavSettled,
  launchDesktopApp,
  seedDesktopFeatureFlags,
} from "./helpers/desktop-app";

const LABS_NAV_FLAG_KEY = "labsNav";
const AGENTS_NAV_FLAG_KEY = "agentsNav";
const DOCS_HELP_FLAG_KEY = "docsHelp";
const LABS_SECTION_NAME = "Labs";
const SESSIONS_NAV_NAME = "Sessions";

async function landOnUngatedPage(page: Page): Promise<void> {
  await gotoNavSettled(page, "dashboard");
}

test.describe("desktop Labs gating withdraws its surfaces", () => {
  test("withdraws the Labs nav section when Labs is off", async () => {
    const { page, pageErrors, cleanup } = await launchDesktopApp({
      beforeLaunch: (userDataDir) => {
        seedDesktopFeatureFlags(userDataDir, {
          [LABS_NAV_FLAG_KEY]: false,
        });
      },
      userDataPrefix: "desktop-labs-off-e2e-",
    });

    try {
      await landOnUngatedPage(page);

      await expect(
        page.getByRole("button", { name: LABS_SECTION_NAME })
      ).toHaveCount(0);
      await expect(
        page.getByRole("link", { exact: true, name: SESSIONS_NAV_NAME })
      ).toBeVisible();

      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  });

  test("keeps the Labs nav section when Labs is on", async () => {
    const { page, pageErrors, cleanup } = await launchDesktopApp({
      userDataPrefix: "desktop-labs-on-e2e-",
    });

    try {
      await landOnUngatedPage(page);

      await expect(
        page.getByRole("button", { name: LABS_SECTION_NAME })
      ).toBeVisible();

      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  });

  test("withdraws #/agents and #/agents/:slug when the Agents gate is off", async () => {
    const { page, pageErrors, cleanup } = await launchDesktopApp({
      beforeLaunch: (userDataDir) => {
        seedDesktopFeatureFlags(userDataDir, {
          [AGENTS_NAV_FLAG_KEY]: false,
          [LABS_NAV_FLAG_KEY]: true,
        });
      },
      userDataPrefix: "desktop-agents-nav-off-e2e-",
    });

    try {
      await gotoHash(page, "/agents");
      await expect(page.getByText("Agents is turned off")).toBeVisible({
        timeout: 30_000,
      });

      await gotoHash(page, "/agents/reviewer-bot");
      await expect(page.getByText("Agents is turned off")).toBeVisible({
        timeout: 30_000,
      });
      await expect(
        page.getByRole("link", { name: "Go to Dashboard" })
      ).toBeVisible();

      await expect(
        page.getByRole("link", { exact: true, name: "Sessions" })
      ).toBeVisible();

      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  });

  test("leaves #/help blank when its gate is closed", async () => {
    const { page, pageErrors, cleanup } = await launchDesktopApp({
      beforeLaunch: (userDataDir) => {
        seedDesktopFeatureFlags(userDataDir, {
          [LABS_NAV_FLAG_KEY]: true,
          [AGENTS_NAV_FLAG_KEY]: false,
          [DOCS_HELP_FLAG_KEY]: false,
        });
      },
      userDataPrefix: "desktop-help-gate-closed-e2e-",
    });

    try {
      for (const [hashPath, title] of [["/help", "Help"]] as const) {
        await gotoHash(page, hashPath);
        await expect(
          page.locator("header").getByText(title, { exact: true })
        ).toBeVisible({ timeout: 30_000 });
        await expect(page.getByText(`${title} is turned off`)).toHaveCount(0);
      }

      await gotoHash(page, "/agents");
      await expect(page.getByText("Agents is turned off")).toBeVisible({
        timeout: 30_000,
      });

      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  });
});
