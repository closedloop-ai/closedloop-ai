import { expect, type Locator, type Page, test } from "@playwright/test";
import { launchDesktopApp } from "./helpers/desktop-app";

const LABS_SECTION_NAME = "Labs";

function sidebar(page: Page): Locator {
  return page.locator('[data-slot="sidebar"]');
}

function labsToggle(page: Page): Locator {
  return sidebar(page).getByRole("button", { name: LABS_SECTION_NAME });
}

function sidebarSearchBox(page: Page): Locator {
  return sidebar(page).getByRole("textbox", { name: "Search" });
}

function sidebarLink(page: Page, name: string): Locator {
  return sidebar(page).getByRole("link", { exact: true, name });
}

test.describe("desktop Labs holds the Search control", () => {
  test("keeps Search out of the DOM until Labs is opened", async () => {
    const { page, pageErrors, cleanup } = await launchDesktopApp({
      userDataPrefix: "desktop-labs-membership-e2e-",
    });

    try {
      await expect(labsToggle(page)).toBeVisible({ timeout: 30_000 });
      await expect(labsToggle(page)).toHaveAttribute("aria-expanded", "false");

      await expect(sidebarSearchBox(page)).toHaveCount(0);

      await labsToggle(page).click();
      await expect(labsToggle(page)).toHaveAttribute("aria-expanded", "true");

      await expect(sidebarSearchBox(page)).toBeVisible({ timeout: 30_000 });
      await expect(sidebarLink(page, "Insights")).toBeVisible();

      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  });

  test("takes Search away again when Labs is collapsed", async () => {
    const { page, pageErrors, cleanup } = await launchDesktopApp({
      userDataPrefix: "desktop-labs-membership-collapse-e2e-",
    });

    try {
      await expect(labsToggle(page)).toBeVisible({ timeout: 30_000 });
      await labsToggle(page).click();
      await expect(sidebarSearchBox(page)).toBeVisible({ timeout: 30_000 });

      await labsToggle(page).click();
      await expect(labsToggle(page)).toHaveAttribute("aria-expanded", "false");

      await expect(sidebarSearchBox(page)).toHaveCount(0);
      await expect(sidebarLink(page, "Sessions")).toBeVisible();

      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  });
});
