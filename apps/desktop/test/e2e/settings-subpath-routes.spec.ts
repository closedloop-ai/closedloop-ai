import { expect, test } from "@playwright/test";
import {
  gotoHash,
  launchDesktopApp,
  SETTINGS_SHELL_TEST_ID,
} from "./helpers/desktop-app";

type SettingsSubpathCase = {
  hash: string;
  query: string;
};

const MOUNT_TIMEOUT_MS = 30_000;

const DESKTOP_APP_HEADING = "Desktop App";

const DESKTOP_APP_LOCAL_CONTROL = "Auth Mode";

const CASES: SettingsSubpathCase[] = [
  { hash: "/settings/account", query: "tab=account" },
  { hash: "/settings/security", query: "panel=desktop-app" },
  { hash: "/settings/relay-gateway", query: "panel=desktop-app" },
  { hash: "/settings/cli-tools", query: "panel=desktop-app" },
];

test.describe("Settings subpath routes", () => {
  for (const { hash, query } of CASES) {
    test(`${hash} normalizes onto the canonical Settings route and opens Settings`, async () => {
      const launched = await launchDesktopApp();
      const { page, pageErrors, cleanup } = launched;
      try {
        await gotoHash(page, hash);

        await expect
          .poll(() => page.evaluate(() => window.location.hash))
          .toBe(`#/settings?${query}`);
        await expect(page.getByTestId(SETTINGS_SHELL_TEST_ID)).toBeVisible({
          timeout: MOUNT_TIMEOUT_MS,
        });
        expect(pageErrors).toEqual([]);
      } finally {
        await cleanup();
      }
    });
  }

  test("mounts Desktop App and its machine-local controls with no flag seeded", async () => {
    const { page, cleanup } = await launchDesktopApp();
    try {
      await gotoHash(page, "/settings/security");
      const shell = page.getByTestId(SETTINGS_SHELL_TEST_ID);
      await expect(shell).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });

      await expect(
        shell.getByRole("heading", { name: DESKTOP_APP_HEADING })
      ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
      await expect(shell.getByText(DESKTOP_APP_LOCAL_CONTROL)).toBeVisible({
        timeout: MOUNT_TIMEOUT_MS,
      });
    } finally {
      await cleanup();
    }
  });
});
