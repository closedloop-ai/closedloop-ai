import { expect, test } from "@playwright/test";
import { DESKTOP_LABS_NAV_SECTION_STORAGE_KEY } from "../../src/renderer/components/layout/sidebar-persistence";
import { launchDesktopApp } from "./helpers/desktop-app";

const INSIGHTS_LINK_NAME = "Insights";

test.describe("Labs nav reload persistence", () => {
  test("keeps Labs expanded after a full desktop renderer reload", async () => {
    const { app, page, pageErrors, cleanup } = await launchDesktopApp({
      userDataPrefix: "desktop-labs-reload-e2e-",
    });

    try {
      const labsToggle = page.getByRole("button", { name: "Labs" });
      await expect(labsToggle).toHaveAttribute("aria-expanded", "false");
      await expect(
        page.getByRole("link", { name: INSIGHTS_LINK_NAME })
      ).toHaveCount(0);

      await labsToggle.click();

      await expect(labsToggle).toHaveAttribute("aria-expanded", "true");
      await expect(
        page.getByRole("link", { name: INSIGHTS_LINK_NAME })
      ).toBeVisible();
      await expect
        .poll(() =>
          page.evaluate(
            (key) => window.localStorage.getItem(key),
            DESKTOP_LABS_NAV_SECTION_STORAGE_KEY
          )
        )
        .toBe("true");

      await Promise.all([
        page.waitForEvent("framenavigated"),
        app.evaluate(({ BrowserWindow }) => {
          BrowserWindow.getAllWindows()[0]?.webContents.reload();
        }),
      ]);
      await page.waitForLoadState("domcontentloaded");

      await expect(page.getByRole("button", { name: "Labs" })).toHaveAttribute(
        "aria-expanded",
        "true"
      );
      await expect(
        page.getByRole("link", { name: INSIGHTS_LINK_NAME })
      ).toBeVisible();
      const persistedAfterReload = await page.evaluate(
        (key) => window.localStorage.getItem(key),
        DESKTOP_LABS_NAV_SECTION_STORAGE_KEY
      );
      expect(persistedAfterReload).toBe("true");
      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  });
});
