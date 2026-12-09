import { expect, type Page, test } from "@playwright/test";
import { DESKTOP_DOCS_HELP_FEATURE_FLAG_KEY } from "../../src/shared/desktop-docs-help-flag";
import {
  launchDesktopApp,
  seedDesktopFeatureFlags,
} from "./helpers/desktop-app";
import { mergeE2eFeatureFlagAssignment } from "./helpers/e2e-feature-flag-assignment-seed";

async function expandLabsSection(page: Page): Promise<void> {
  const labsToggle = page.getByRole("button", { name: "Labs" });
  await expect(labsToggle).toBeVisible({ timeout: 30_000 });
  await labsToggle.click();
  await expect(labsToggle).toHaveAttribute("aria-expanded", "true");
}

function labsControlLink(page: Page) {
  return page.getByRole("link", { name: "Insights", exact: true });
}

function helpNavLink(page: Page) {
  return page.getByRole("link", { name: "Help", exact: true });
}

test.describe("desktop Labs feature-flag seeding contract", () => {
  test("a flag seeded ON by seedDesktopFeatureFlags reaches the renderer and opens its gate", async () => {
    const { page, cleanup } = await launchDesktopApp({
      userDataPrefix: "desktop-labs-flag-seed-on-e2e-",
      beforeLaunch: (userDataDir) => {
        seedDesktopFeatureFlags(userDataDir, {
          [DESKTOP_DOCS_HELP_FEATURE_FLAG_KEY]: true,
        });
      },
    });

    try {
      await expandLabsSection(page);
      await expect(labsControlLink(page)).toBeVisible({ timeout: 30_000 });

      await expect(helpNavLink(page)).toBeVisible({ timeout: 30_000 });
    } finally {
      await cleanup();
    }
  });

  test("a flag seeded ON through the assignment ALONE opens its gate", async () => {
    const { page, cleanup } = await launchDesktopApp({
      userDataPrefix: "desktop-labs-flag-seed-assignment-e2e-",
      beforeLaunch: (userDataDir) => {
        mergeE2eFeatureFlagAssignment(userDataDir, {
          [DESKTOP_DOCS_HELP_FEATURE_FLAG_KEY]: true,
        });
      },
    });

    try {
      await expandLabsSection(page);
      await expect(labsControlLink(page)).toBeVisible({ timeout: 30_000 });

      await expect(helpNavLink(page)).toBeVisible({ timeout: 30_000 });
    } finally {
      await cleanup();
    }
  });

  test("the same flag left unseeded keeps its gate closed", async () => {
    const { page, cleanup } = await launchDesktopApp({
      userDataPrefix: "desktop-labs-flag-seed-off-e2e-",
    });

    try {
      await expandLabsSection(page);
      await expect(labsControlLink(page)).toBeVisible({ timeout: 30_000 });

      await expect(helpNavLink(page)).toHaveCount(0);
    } finally {
      await cleanup();
    }
  });
});
