import { expect, test } from "@playwright/test";
import {
  LIST_TOOLBAR_FILTER_LABEL,
  LIST_TOOLBAR_SEARCH_LABEL,
} from "@repo/app/shared/components/list-toolbar-copy.ts";
import { MIN_WINDOW_WIDTH } from "../../src/shared/window-defaults.js";
import {
  browserViewportWidth,
  setBrowserWindowContentSize,
  setBrowserWindowZoomFactor,
} from "./helpers/browser-window-size";
import {
  clickDesktopDateRange,
  DesktopDateRangeLabel,
  gotoHash,
  gotoNav,
  launchDesktopApp,
} from "./helpers/desktop-app";
import { mergeE2eFeatureFlagAssignment } from "./helpers/e2e-feature-flag-assignment-seed";
import {
  type SessionListSeed,
  seedSessionsList,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";
import {
  cleanupSeededSessionsDirs,
  makeSeededSessionsDirs,
  seededSessionsEnv,
} from "./helpers/seeded-sessions-list";

const SORT_WITH_ONE_RULE = /^Sort\s*1$/;

const FIRST_SEEDED_SESSION_NAME = "ISS-9107 desktop v2 mount";
const SEEDED_SESSION_COUNT = 30;
const SECOND_SEEDED_SESSION_NAME = "ISS-8756 desktop page-size row 2";

const LABS_SEARCH_TERM = "v2 mount";

const LABS_SEARCH_CHIP_REMOVE = `Remove Search: ${LABS_SEARCH_TERM} filter`;
const SEARCH_PARAM_PATTERN = /[?&]search=/;

const SEEDED_SESSIONS: SessionListSeed[] = Array.from(
  { length: SEEDED_SESSION_COUNT },
  (_value, index) => {
    const at = seededSessionAt(index);
    return {
      at,
      lastActivityAt: at,
      name:
        index === 0
          ? FIRST_SEEDED_SESSION_NAME
          : `ISS-8756 desktop page-size row ${index + 1}`,
      sessionId: `iss-8756-page-size-${index + 1}`,
    };
  }
);

async function withSessionsAt(
  prefix: string,
  assertions: (
    page: Awaited<ReturnType<typeof launchDesktopApp>>["page"],
    app: Awaited<ReturnType<typeof launchDesktopApp>>["app"]
  ) => Promise<void>,
  beforeLaunch: (userDataDir: string) => void = seedEmptyFeatureFlagAssignment
): Promise<void> {
  const dirs = makeSeededSessionsDirs(prefix);
  const env = seededSessionsEnv(dirs);
  try {
    const first = await launchDesktopApp({
      beforeLaunch,
      env,
      keepUserDataDir: true,
      userDataDir: dirs.userDataDir,
    });
    try {
      await waitForBranchesSchema(dirs.userDataDir);
    } finally {
      await first.cleanup();
    }

    await seedSessionsList(dirs.userDataDir, SEEDED_SESSIONS);

    const { app, page, pageErrors, cleanup } = await launchDesktopApp({
      beforeLaunch,
      env,
      keepUserDataDir: true,
      userDataDir: dirs.userDataDir,
    });
    try {
      await gotoNav(page, "sessions");

      await clickDesktopDateRange(page, DesktopDateRangeLabel.AllTime);
      await expect(
        page.getByRole("link", { name: FIRST_SEEDED_SESSION_NAME })
      ).toBeVisible({ timeout: 30_000 });

      await assertions(page, app);

      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  } finally {
    cleanupSeededSessionsDirs(dirs);
  }
}

function seededSessionAt(index: number): string {
  return new Date(Date.now() - index * 60_000).toISOString();
}

/**
 * ISS-13102 (operator ruling, 2026-10-26): the toolbar search box is gone, but
 * Labs search still sends a term to Desktop Sessions as `?search=` (AC-5). The
 * list stays narrowed by it, says so with the existing ISS-8966 chip, and the
 * chip's own remove control clears it.
 */
test("[ISS-13102] a Labs-written search narrows desktop Sessions and clears through its chip", async () => {
  test.setTimeout(300_000);

  await withSessionsAt("iss-13102-labs-search", async (page) => {
    await expect(
      page.getByRole("textbox", {
        name: LIST_TOOLBAR_SEARCH_LABEL,
        exact: true,
      })
    ).toHaveCount(0);
    await gotoHash(
      page,
      `/sessions?search=${encodeURIComponent(LABS_SEARCH_TERM)}`
    );
    await expect(
      page.getByRole("link", { name: FIRST_SEEDED_SESSION_NAME })
    ).toBeVisible({ timeout: 30_000 });
    await expect(
      page.getByRole("link", {
        exact: true,
        name: SECOND_SEEDED_SESSION_NAME,
      })
    ).toHaveCount(0);
    const removeChip = page.getByRole("button", {
      name: LABS_SEARCH_CHIP_REMOVE,
    });
    await expect(removeChip).toBeVisible();
    await removeChip.click();
    await expect(page).not.toHaveURL(SEARCH_PARAM_PATTERN);
    await expect(
      page.getByRole("link", {
        exact: true,
        name: SECOND_SEEDED_SESSION_NAME,
      })
    ).toBeVisible({ timeout: 30_000 });
  });
});

test("[ISS-9523][ISS-9606] the adjacent Sessions toolbar stays wide at 960px, compacts below 768px, and responds to 400% zoom", async () => {
  test.setTimeout(300_000);

  await withSessionsAt("iss-10901-sessions-toolbar", async (page, app) => {
    await setBrowserWindowContentSize(app, { height: 900, width: 960 });
    await expect.poll(() => browserViewportWidth(page)).toBe(960);
    const list = page.getByTestId("sessions-history-list");
    expect(await list.getByRole("columnheader").count()).toBeGreaterThan(1);

    await expect(
      page.getByRole("button", { name: LIST_TOOLBAR_FILTER_LABEL, exact: true })
    ).toBeVisible();
    const sorts = page.getByRole("button", { name: sortedByPattern });
    const group = page.getByRole("button", { name: "Group", exact: true });
    const options = page.getByRole("button", { name: "Options", exact: true });
    await expect(sorts).toHaveText(SORT_WITH_ONE_RULE);
    await expect(group).toBeVisible();
    await expect(options).toBeVisible();
    await expect(
      page.getByRole("button", { name: "View", exact: true })
    ).toHaveCount(0);

    await sorts.click();
    await page.keyboard.press("Escape");

    await expect(sorts).toBeFocused();
    for (let attempt = 0; attempt < 3; attempt++) {
      await page.keyboard.press("Tab");
      if (
        await group.evaluate((element) => element === document.activeElement)
      ) {
        break;
      }
    }
    await expect(group).toBeFocused();
    expect(
      await group.evaluate((element) => element.matches(":focus-visible"))
    ).toBe(true);
    await page.keyboard.press("Tab");
    await expect(options).toBeFocused();
    expect(
      await options.evaluate((element) => element.matches(":focus-visible"))
    ).toBe(true);

    await setBrowserWindowContentSize(app, {
      height: 844,
      width: MIN_WINDOW_WIDTH,
    });
    await expect.poll(() => browserViewportWidth(page)).toBe(MIN_WINDOW_WIDTH);

    await expect
      .poll(async () =>
        Number(await list.getByRole("grid").getAttribute("aria-colcount"))
      )
      .toBeGreaterThan(1);
    await expect
      .poll(() => list.getByRole("columnheader").count())
      .toBeGreaterThan(1);
    await expect(
      page.getByRole("button", { name: "View", exact: true })
    ).toBeVisible();

    await setBrowserWindowContentSize(app, { height: 900, width: 1280 });
    await expect.poll(() => browserViewportWidth(page)).toBe(1280);
    await expect
      .poll(() => list.getByRole("columnheader").count())
      .toBeGreaterThan(1);

    await setBrowserWindowZoomFactor(app, 4);
    await expect
      .poll(() =>
        page.evaluate(() => ({
          innerWidth: globalThis.innerWidth,
          visualViewportScale: globalThis.visualViewport?.scale,
          visualViewportWidth: globalThis.visualViewport?.width,
        }))
      )
      .toEqual({
        innerWidth: 320,
        visualViewportScale: 1,
        visualViewportWidth: 320,
      });

    await expect
      .poll(async () =>
        Number(await list.getByRole("grid").getAttribute("aria-colcount"))
      )
      .toBeGreaterThan(1);
    await expect
      .poll(() => list.getByRole("columnheader").count())
      .toBeGreaterThan(1);
    await expect(list.locator('[data-slot="card"]')).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "View", exact: true })
    ).toBeVisible();
    await expect(group).toHaveCount(0);
    await expect(options).toHaveCount(0);
    await expect(sorts).toHaveCount(0);
    expect(
      await page.evaluate(
        () =>
          globalThis.document.documentElement.scrollWidth <=
          globalThis.document.documentElement.clientWidth
      )
    ).toBe(true);
  });
});

const sortedByPattern = /^Sorted by /;

function seedEmptyFeatureFlagAssignment(userDataDir: string): void {
  mergeE2eFeatureFlagAssignment(userDataDir, {});
}
