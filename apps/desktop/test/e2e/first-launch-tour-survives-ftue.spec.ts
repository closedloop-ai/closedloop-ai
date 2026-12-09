import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { WORKSPACE_MENU_TRIGGER_LABEL } from "@repo/api/src/types/workspace-menu.ts";
import { GETTING_STARTED_CARD_LABEL } from "@repo/app/onboarding/components/getting-started-card-shell.tsx";
import { DESKTOP_WELCOME_CTA_LABEL } from "@repo/app/onboarding/components/guided-onboarding-welcome-copy.ts";
import {
  dashboardOnboardedStorageKey,
  dashboardTourSeenStorageKey,
  desktopGuestGuidedOnboardingStorageKey,
} from "../../src/renderer/components/dashboard/dashboard-storage-keys";
import {
  activeNavPanel,
  gotoNav,
  gotoNavSettled,
  launchDesktopApp,
} from "./helpers/desktop-app";
import { seedClaudeTranscripts } from "./helpers/seed";

const CONTINUE_BUTTON = "Continue";
const SESSION_DISCOVERY_EYEBROW = "Session discovery";
const ACCOUNT_EYEBROW = "Create your account";
const SKIP_ACCOUNT_BUTTON = "Skip for now";
const TOUR_BLOCKER_SELECTOR = 'button[aria-label="Skip tour"]';
const SKIP_TOUR_NAME = "Skip tour";
const ROW_ANCHORS = "[data-tour]";
const STEP_BUDGET_MS = 30_000;
const ARM_BUDGET_MS = 90_000;
const SEEDED_SESSIONS = Array.from({ length: 12 }, (_, index) => ({
  sessionId: `iss-10570-${index}`,
  slug: `iss-10570-${index}`,
}));

test("ISS-11204: the tour starts only after the FTUE takeover closes", async () => {
  test.setTimeout(360_000);

  const homes = createHarnessHomes();
  seedClaudeTranscripts(homes.env.CLAUDE_HOME, SEEDED_SESSIONS);
  const userDataDir = await seedFirstRunGuestProfile(homes.env);
  const launched = await launchDesktopApp({
    env: homes.env,
    keepFirstRunState: true,
    keepUserDataDir: true,
    userDataDir,
  });

  try {
    await gotoNavSettled(launched.page, "dashboard", STEP_BUDGET_MS);

    await launched.page
      .getByRole("button", { name: DESKTOP_WELCOME_CTA_LABEL })
      .click({ timeout: STEP_BUDGET_MS });
    await expect(
      launched.page.getByText(SESSION_DISCOVERY_EYEBROW)
    ).toBeVisible({ timeout: STEP_BUDGET_MS });

    const dashboard = activeNavPanel(launched.page, "dashboard");
    await expect
      .poll(() => dashboard.locator(ROW_ANCHORS).count(), {
        message: "the dashboard behind the takeover drew its row anchors",
        timeout: ARM_BUDGET_MS,
      })
      .toBeGreaterThan(0);

    await expect(launched.page.locator(TOUR_BLOCKER_SELECTOR)).toHaveCount(0);
    await expect(
      launched.page.getByRole("button", { name: SKIP_TOUR_NAME })
    ).toHaveCount(0);

    const accountTrigger = launched.page.getByRole("button", {
      name: WORKSPACE_MENU_TRIGGER_LABEL,
    });
    await expect(accountTrigger).toHaveCount(0);
    await expect(
      launched.page.getByRole("button", {
        includeHidden: true,
        name: WORKSPACE_MENU_TRIGGER_LABEL,
      })
    ).toHaveCount(1);

    await expect(gettingStartedRegion(launched.page)).toHaveCount(0);

    expect(await readOnboardedLatch(launched.page)).toBeNull();
    await launched.page.screenshot({
      path: test.info().outputPath("onboarding-no-tour.png"),
    });

    await gotoNavSettled(launched.page, "sessions", STEP_BUDGET_MS);
    await gotoNavSettled(launched.page, "dashboard", STEP_BUDGET_MS);
    await expect(
      launched.page.getByText(SESSION_DISCOVERY_EYEBROW)
    ).toBeVisible({ timeout: STEP_BUDGET_MS });
    expect(await readOnboardedLatch(launched.page)).toBeNull();

    await launched.page
      .getByRole("button", { name: CONTINUE_BUTTON })
      .click({ timeout: STEP_BUDGET_MS });
    await expect(launched.page.getByText(ACCOUNT_EYEBROW)).toBeVisible({
      timeout: STEP_BUDGET_MS,
    });
    await launched.page
      .getByRole("button", { name: SKIP_ACCOUNT_BUTTON })
      .click({ timeout: STEP_BUDGET_MS });
    await expect(launched.page.getByText(ACCOUNT_EYEBROW)).toBeHidden({
      timeout: STEP_BUDGET_MS,
    });

    await expect(gettingStartedRegion(launched.page)).toHaveCount(1, {
      timeout: STEP_BUDGET_MS,
    });
    await expect(
      launched.page.getByRole("region", { name: GETTING_STARTED_CARD_LABEL })
    ).toBeVisible({ timeout: STEP_BUDGET_MS });

    await expect(launched.page.locator(TOUR_BLOCKER_SELECTOR)).toBeVisible({
      timeout: STEP_BUDGET_MS,
    });
    await expect
      .poll(
        () =>
          launched.page.getByRole("button", { name: SKIP_TOUR_NAME }).count(),
        {
          message: "the tour's skip control is announceable once uncovered",
          timeout: STEP_BUDGET_MS,
        }
      )
      .toBeGreaterThan(0);
    await expect
      .poll(() => readOnboardedLatch(launched.page), {
        message: "the arm writes the first-launch latch once the cover is gone",
        timeout: ARM_BUDGET_MS,
      })
      .toBe("1");
    await launched.page.screenshot({
      path: test.info().outputPath("tour-after-onboarding.png"),
    });
    expect(launched.pageErrors).toEqual([]);
  } finally {
    await launched.cleanup();
    fs.rmSync(userDataDir, { recursive: true, force: true });
    removeDirs(homes.dirs);
  }
});

async function seedFirstRunGuestProfile(
  env: Record<string, string>
): Promise<string> {
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-iss10570-tour-ftue-")
  );
  const first = await launchDesktopApp({
    env,
    keepFirstRunState: true,
    keepUserDataDir: true,
    userDataDir,
  });
  try {
    await gotoNav(first.page, "dashboard");
    await first.page.evaluate(
      ([tourSeenKey, guestRunKey, onboardedKey]) => {
        localStorage.removeItem(tourSeenKey);
        localStorage.removeItem(onboardedKey);
        localStorage.removeItem(guestRunKey);
      },
      [
        dashboardTourSeenStorageKey,
        desktopGuestGuidedOnboardingStorageKey,
        dashboardOnboardedStorageKey,
      ]
    );
  } finally {
    await first.cleanup();
  }
  return userDataDir;
}

function createHarnessHomes(): {
  env: Record<string, string>;
  dirs: string[];
} {
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-iss10570-claude-")
  );
  const codexHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-iss10570-codex-")
  );
  return {
    dirs: [claudeHome, codexHome],
    env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
  };
}

function removeDirs(dirs: string[]): void {
  for (const dir of dirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function readOnboardedLatch(page: Page): Promise<string | null> {
  return page.evaluate(
    (key) => localStorage.getItem(key),
    dashboardOnboardedStorageKey
  );
}

function gettingStartedRegion(page: Page): Locator {
  return page.getByRole("region", {
    includeHidden: true,
    name: GETTING_STARTED_CARD_LABEL,
  });
}
