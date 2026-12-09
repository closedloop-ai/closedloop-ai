import { expect, test } from "@playwright/test";
import { launchDesktopApp } from "./helpers/desktop-app";

const ARTIFACTS_GROUP_LABEL = "Artifacts";
const ARTIFACTS_MEMBER_LABELS = ["Sessions", "Branches"] as const;
const LABS_ONLY_LABEL = "Insights";
const SIDEBAR_GROUP_SLOT = '[data-slot="sidebar-group"]';

test("the launched desktop shell renders the Artifacts nav group over Sessions and Branches", async () => {
  test.setTimeout(180_000);

  const { page, pageErrors, cleanup } = await launchDesktopApp({
    userDataPrefix: "desktop-artifacts-nav-section-e2e-",
  });

  try {
    const artifactsToggle = page.getByRole("button", {
      name: ARTIFACTS_GROUP_LABEL,
      exact: true,
    });
    await expect(artifactsToggle).toBeVisible({ timeout: 30_000 });
    await expect(artifactsToggle).toHaveAttribute("aria-expanded", "true");

    const artifactsGroup = page
      .locator(SIDEBAR_GROUP_SLOT)
      .filter({ has: artifactsToggle });

    for (const label of ARTIFACTS_MEMBER_LABELS) {
      await expect(
        artifactsGroup.getByRole("link", { name: label, exact: true })
      ).toBeVisible();
    }
    await expect(
      artifactsGroup.getByRole("link", { name: LABS_ONLY_LABEL, exact: true })
    ).toHaveCount(0);

    await artifactsToggle.click();
    await expect(artifactsToggle).toHaveAttribute("aria-expanded", "false");
    for (const label of ARTIFACTS_MEMBER_LABELS) {
      await expect(
        artifactsGroup.getByRole("link", { name: label, exact: true })
      ).toHaveCount(0);
    }

    await artifactsToggle.click();
    await expect(artifactsToggle).toHaveAttribute("aria-expanded", "true");
    for (const label of ARTIFACTS_MEMBER_LABELS) {
      await expect(
        artifactsGroup.getByRole("link", { name: label, exact: true })
      ).toBeVisible();
    }

    expect(pageErrors).toEqual([]);
  } finally {
    await cleanup();
  }
});
