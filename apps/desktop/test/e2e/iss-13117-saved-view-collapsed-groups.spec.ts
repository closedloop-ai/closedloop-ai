import { expect, test } from "@playwright/test";
import {
  COSIMO_CHENAULT,
  UNASSIGNED_BAND,
  ZARA_QUINN,
} from "../../../../e2e/helpers/owner-group-order-fixture.ts";
import {
  applyView,
  expectBandOpen,
  expectEveryBandOpen,
  expectOwnerBands,
  firstBand,
  ownerBand,
  saveCurrentView,
  selectPrimaryGrouping,
} from "../../../../e2e/helpers/owner-group-order-ui.ts";
import { gotoHash } from "./helpers/desktop-app";
import {
  OWNER_ORDER_DESKTOP_TIMEOUT_MS,
  withOwnerOrderProjectApp,
} from "./helpers/owner-group-order-desktop";
import { projectPath, projectsPath } from "./helpers/projects-parity-cloud";

const DEFAULT_VIEW = "Default view";
const ONE_COLLAPSED = "Zara collapsed";
const TWO_COLLAPSED = "Zara and Cosimo collapsed";
const RECENT_PROJECT_VIEW = "Recent project activity";
const VIEW_NAMES = [
  DEFAULT_VIEW,
  ONE_COLLAPSED,
  TWO_COLLAPSED,
  RECENT_PROJECT_VIEW,
] as const;

test("ISS-13117 AC-1 AC-2 AC-3 AC-4 AC-5 AC-6 Desktop saved Project view restores its collapsed Owner bands after another view and after navigating away, leaves another axis's collapsed bands alone, and a built-in view leaves collapse untouched", async () => {
  test.setTimeout(240_000);
  await withOwnerOrderProjectApp("owner-order-saved-view", async (page) => {
    await gotoHash(page, `${projectPath}?group=owner`);
    await expectOwnerBands(page, OWNER_ORDER_DESKTOP_TIMEOUT_MS);
    await expectEveryBandOpen(page);

    await ownerBand(page, ZARA_QUINN).click();
    await expectBandOpen(page, ZARA_QUINN, false);
    await saveCurrentView(page, ONE_COLLAPSED, VIEW_NAMES);

    await ownerBand(page, COSIMO_CHENAULT).click();
    await expectBandOpen(page, COSIMO_CHENAULT, false);
    await saveCurrentView(page, TWO_COLLAPSED, VIEW_NAMES);

    await applyView(page, DEFAULT_VIEW, VIEW_NAMES);
    await expect(ownerBand(page, ZARA_QUINN)).toHaveCount(0);

    await gotoHash(page, projectsPath);
    await gotoHash(page, projectPath);
    await applyView(page, ONE_COLLAPSED, VIEW_NAMES);
    await expectOwnerBands(page, OWNER_ORDER_DESKTOP_TIMEOUT_MS);
    await expectBandOpen(page, ZARA_QUINN, false);
    await expectBandOpen(page, COSIMO_CHENAULT, true);
    await expectBandOpen(page, UNASSIGNED_BAND, true);

    await applyView(page, TWO_COLLAPSED, VIEW_NAMES);
    await expectBandOpen(page, ZARA_QUINN, false);
    await expectBandOpen(page, COSIMO_CHENAULT, false);

    await applyView(page, ONE_COLLAPSED, VIEW_NAMES);
    await expectBandOpen(page, ZARA_QUINN, false);
    await expectBandOpen(page, COSIMO_CHENAULT, true);

    await selectPrimaryGrouping(page, "Status");
    await expect(ownerBand(page, ZARA_QUINN)).toHaveCount(0);
    await expectEveryBandOpen(page);
    await firstBand(page).click();
    await expect(firstBand(page)).toHaveAttribute("aria-expanded", "false");
    await applyView(page, ONE_COLLAPSED, VIEW_NAMES);
    await expectBandOpen(page, ZARA_QUINN, false);
    await expectBandOpen(page, COSIMO_CHENAULT, true);
    await selectPrimaryGrouping(page, "Status");
    await expect(firstBand(page)).toHaveAttribute("aria-expanded", "false");

    await selectPrimaryGrouping(page, "Owner");
    await ownerBand(page, COSIMO_CHENAULT).click();
    await expectBandOpen(page, COSIMO_CHENAULT, false);
    await applyView(page, RECENT_PROJECT_VIEW, VIEW_NAMES);
    await expect(firstBand(page)).toHaveAttribute("aria-expanded", "false");
    await selectPrimaryGrouping(page, "Owner");
    await expectBandOpen(page, ZARA_QUINN, false);
    await expectBandOpen(page, COSIMO_CHENAULT, false);
  });
});
