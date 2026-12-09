import { expect, test } from "@playwright/test";
import {
  breadcrumbNav,
  gotoNav,
  launchDesktopApp,
} from "./helpers/desktop-app";

const LEGACY_AGENTS_ALIASES = ["skills", "tools", "subagents"] as const;

test("legacy Packs-Lab hashes still land on the Agents workspace", async () => {
  const { page, pageErrors, cleanup } = await launchDesktopApp({
    userDataPrefix: "desktop-legacy-nav-aliases-e2e-",
  });

  try {
    for (const alias of LEGACY_AGENTS_ALIASES) {
      await gotoNav(page, "dashboard");
      await expect(
        breadcrumbNav(page).getByText("Dashboard", { exact: true })
      ).toBeVisible({ timeout: 30_000 });

      await gotoNav(page, alias);

      await expect(
        breadcrumbNav(page).getByText("Agents", { exact: true }),
        `#/${alias} should resolve to the Agents workspace`
      ).toBeVisible({ timeout: 30_000 });
    }

    expect(pageErrors).toEqual([]);
  } finally {
    await cleanup();
  }
});
