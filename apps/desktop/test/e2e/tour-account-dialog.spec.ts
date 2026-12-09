import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { InsightsSection } from "@closedloop-ai/loops-api/insights";
import { expect, type Page, test } from "@playwright/test";
import {
  WORKSPACE_MENU_ENTRY_LABEL,
  WorkspaceMenuEntryId,
} from "@repo/api/src/types/workspace-menu.ts";
import { DashboardTourAnchor } from "@repo/app/insights/components/overview/dashboard-tour-anchors.ts";
import { DASHBOARD_TOUR_DEFAULT_COMPLETE_LABEL } from "@repo/app/onboarding/components/dashboard-tour/dashboard-tour.tsx";
import {
  dashboardOnboardedStorageKey,
  dashboardTourSeenStorageKey,
} from "../../src/renderer/components/dashboard/dashboard-storage-keys";
import { DASHBOARD_HEADING } from "./helpers/dashboard-header-copy";
import { expectFixtureInsideDefaultDateWindow } from "./helpers/date-window-fixture-guard";
import { gotoNav, launchDesktopApp } from "./helpers/desktop-app";
import { clearE2eFeatureFlagAssignment } from "./helpers/e2e-feature-flag-assignment-seed";
import {
  readInsightsSectionHold,
  releaseInsightsSectionHold,
} from "./helpers/insights-section-hold-gate";
import { installOpenExternalSpy } from "./helpers/open-external-spy";
import {
  seedSessionsList,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";

const TOUR_DOCK_SELECTOR = "[data-tour-btn]";
const TOUR_BLOCKER_SELECTOR = 'button[aria-label="Skip tour"]';
const IMPACT_STEP_TITLE = "Connect spend to shipped work";
const SESSIONS_STEP_TITLE = "Open any session for the full story";
const CANONICAL_STEP_TITLES = {
  stats: "Start with the headline metrics",
  impact: IMPACT_STEP_TITLE,
  activity: "See when the work happens",
  sessions: SESSIONS_STEP_TITLE,
  models: "Understand where model spend goes",
  prs: "Track shipping velocity",
} as const;
const CANONICAL_ANCHORS = [
  DashboardTourAnchor.Stats,
  DashboardTourAnchor.Impact,
  DashboardTourAnchor.Activity,
  DashboardTourAnchor.Sessions,
  DashboardTourAnchor.Models,
  DashboardTourAnchor.Prs,
] as const;
const DASHBOARD_EMPTY_TEXT = "No agent sessions yet";
const GUEST_SEED_SESSION_ID = "iss-9728-guest-tour-session";
const AUTH_GITHUB_LABEL = "Continue with GitHub";
const AUTH_GOOGLE_LABEL = "Continue with Google";
const AUTH_EMAIL_FIELD_LABEL = "Email address";
const BACK_LABEL = "Back";
const GUEST_FINISH_LABEL =
  WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.CreateAccount];
const STEP_BUDGET_MS = 30_000;
const ARM_BUDGET_MS = 90_000;
const TOUR_SESSION_AGE_MS = 86_400_000;

test("ISS-9728: a guest's tour follows present canonical beats and ends on the onboarding Account step", async () => {
  test.setTimeout(300_000);

  const homes = createHarnessHomes();
  const userDataDir = await seedOnboardedProfile(
    "desktop-tour-account-",
    homes.env,
    { markOnboarded: false, markTourSeen: false }
  );
  const seededAt = new Date(Date.now() - TOUR_SESSION_AGE_MS).toISOString();
  expectFixtureInsideDefaultDateWindow(seededAt, "guest tour activity");
  await seedSessionsList(userDataDir, [
    {
      sessionId: GUEST_SEED_SESSION_ID,
      at: seededAt,
      name: "ISS-9728 guest tour seed",
    },
  ]);
  const launched = await launchDesktopApp({
    beforeLaunch: clearE2eFeatureFlagAssignment,
    userDataDir,
    env: homes.env,
  });

  try {
    await installOpenExternalSpy(launched.app);
    await gotoNav(launched.page, "dashboard");
    await expect(
      launched.page.getByRole("heading", {
        exact: true,
        level: 1,
        name: DASHBOARD_HEADING,
      })
    ).toBeVisible({ timeout: STEP_BUDGET_MS });
    await expect(launched.page.getByText(DASHBOARD_EMPTY_TEXT)).toHaveCount(0);
    for (const anchor of CANONICAL_ANCHORS) {
      await expect(
        launched.page.locator(`[data-tour="${anchor}"]`)
      ).toBeVisible({ timeout: STEP_BUDGET_MS });
    }

    await expect(async () => {
      const [onboarded, tourSeen] = await launched.page.evaluate(
        (keys) => keys.map((key) => localStorage.getItem(key)),
        [dashboardOnboardedStorageKey, dashboardTourSeenStorageKey]
      );
      expect(onboarded).toBe("1");
      expect(tourSeen).toBeNull();
    }).toPass({ timeout: ARM_BUDGET_MS });

    await openTour(launched.page);
    await advanceTo(launched.page, CANONICAL_STEP_TITLES.impact);
    await launched.page.getByRole("button", { name: "Next" }).click();
    const activityStep = launched.page.getByRole("dialog", {
      name: CANONICAL_STEP_TITLES.activity,
    });
    const sessionsStep = launched.page.getByRole("dialog", {
      name: CANONICAL_STEP_TITLES.sessions,
    });
    await expect(activityStep.or(sessionsStep)).toBeVisible();
    if (await activityStep.isVisible()) {
      await expectStep(launched.page, CANONICAL_STEP_TITLES.activity);
      await advanceTo(launched.page, CANONICAL_STEP_TITLES.sessions);
    } else {
      await expectStep(launched.page, CANONICAL_STEP_TITLES.sessions);
    }
    await advanceTo(launched.page, CANONICAL_STEP_TITLES.models);
    await advanceTo(launched.page, CANONICAL_STEP_TITLES.prs);

    const finalStep = launched.page.getByRole("dialog", {
      name: CANONICAL_STEP_TITLES.prs,
    });
    await expect(finalStep.getByRole("button", { name: "Next" })).toHaveCount(
      0
    );
    await expect(
      finalStep.getByRole("button", {
        name: DASHBOARD_TOUR_DEFAULT_COMPLETE_LABEL,
      })
    ).toHaveCount(0);
    await finalStep.getByRole("button", { name: GUEST_FINISH_LABEL }).click();

    const accountStep = launched.page.getByRole("dialog").filter({
      has: launched.page.getByRole("button", { name: AUTH_GITHUB_LABEL }),
    });
    await expect(accountStep).toBeVisible({ timeout: STEP_BUDGET_MS });
    await expect(
      accountStep.getByRole("button", { name: AUTH_GOOGLE_LABEL })
    ).toBeVisible();
    await expect(
      accountStep.getByRole("textbox", { name: AUTH_EMAIL_FIELD_LABEL })
    ).toBeVisible();
    await expect(launched.page.getByRole("dialog")).toHaveCount(1);

    await launched.app.evaluate(({ shell }) => {
      shell.openExternal = () =>
        Promise.reject(new Error("e2e: no system browser"));
    });
    await accountStep.getByRole("button", { name: AUTH_GITHUB_LABEL }).click();
    await expect(
      accountStep
        .locator('button[aria-busy="true"]')
        .or(accountStep.getByRole("alert"))
    ).toBeVisible({ timeout: STEP_BUDGET_MS });

    await accountStep.getByRole("button", { name: BACK_LABEL }).click();
    await expect(launched.page.getByRole("dialog")).toHaveCount(0, {
      timeout: STEP_BUDGET_MS,
    });
    await expect(
      launched.page.getByRole("heading", {
        exact: true,
        level: 1,
        name: DASHBOARD_HEADING,
      })
    ).toBeVisible();
  } finally {
    await launched.cleanup();
    removeDirs([userDataDir, ...homes.dirs]);
  }
});

test("ISS-12110: Next holds on the current beat until the next beat's Agents read lands", async () => {
  test.setTimeout(300_000);

  const homes = createHarnessHomes();
  const userDataDir = await seedOnboardedProfile(
    "desktop-tour-agents-hold-",
    homes.env,
    { markOnboarded: false, markTourSeen: false }
  );
  const seededAt = new Date(Date.now() - TOUR_SESSION_AGE_MS).toISOString();
  expectFixtureInsideDefaultDateWindow(seededAt, "agents-hold tour activity");
  await seedSessionsList(userDataDir, [
    {
      sessionId: GUEST_SEED_SESSION_ID,
      at: seededAt,
      name: "ISS-12110 agents-hold tour seed",
    },
  ]);
  const launched = await launchDesktopApp({
    beforeLaunch: clearE2eFeatureFlagAssignment,
    env: homes.env,
    insightsSectionHold: InsightsSection.Agents,
    userDataDir,
  });

  try {
    await openTour(launched.page);
    const statsStep = launched.page.getByRole("dialog", {
      name: CANONICAL_STEP_TITLES.stats,
    });
    const next = statsStep.getByRole("button", { name: "Next" });

    await expect
      .poll(async () => (await readInsightsSectionHold(launched.app)).parked, {
        message: "the dashboard's Agents read reached the main process",
        timeout: STEP_BUDGET_MS,
      })
      .toBeGreaterThan(0);

    await expect(next).toHaveAttribute("aria-disabled", "true");
    await next.click({ force: true });
    await expectStep(launched.page, CANONICAL_STEP_TITLES.stats);
    await expect(
      launched.page.getByRole("dialog", { name: CANONICAL_STEP_TITLES.impact })
    ).toHaveCount(0);
    await expect(next).toHaveAttribute("aria-disabled", "true");
    expect(
      (await readInsightsSectionHold(launched.app)).parked
    ).toBeGreaterThan(0);

    await releaseInsightsSectionHold(launched.app);
    await expect(next).toHaveAttribute("aria-disabled", "false", {
      timeout: STEP_BUDGET_MS,
    });
    await advanceTo(launched.page, CANONICAL_STEP_TITLES.impact);
    expect(launched.pageErrors).toEqual([]);
  } finally {
    await launched.cleanup();
    removeDirs([userDataDir, ...homes.dirs]);
  }
});

test("ISS-9728: a guest with no sessions is not recorded as having seen the tour", async () => {
  test.setTimeout(240_000);

  const homes = createHarnessHomes();
  const userDataDir = await seedOnboardedProfile(
    "desktop-tour-empty-",
    homes.env,
    { markTourSeen: false }
  );
  const launched = await launchDesktopApp({
    beforeLaunch: clearE2eFeatureFlagAssignment,
    userDataDir,
    env: homes.env,
  });

  try {
    await gotoNav(launched.page, "dashboard");
    await expect(
      launched.page.getByRole("heading", {
        exact: true,
        level: 1,
        name: DASHBOARD_HEADING,
      })
    ).toBeVisible({ timeout: STEP_BUDGET_MS });
    await expect(launched.page.getByText(DASHBOARD_EMPTY_TEXT)).toBeVisible({
      timeout: STEP_BUDGET_MS,
    });
    for (const anchor of CANONICAL_ANCHORS) {
      await expect(
        launched.page.locator(`[data-tour="${anchor}"]`)
      ).toHaveCount(0);
    }

    await expect(launched.page.locator(TOUR_DOCK_SELECTOR)).toHaveCount(0);
    await expect(launched.page.locator(TOUR_BLOCKER_SELECTOR)).toHaveCount(0);

    await expect(
      launched.page.evaluate(
        (key) => localStorage.getItem(key),
        dashboardTourSeenStorageKey
      )
    ).resolves.toBeNull();
    await expect(
      launched.page.getByRole("button", { name: AUTH_GITHUB_LABEL })
    ).toHaveCount(0);
    await expect(
      launched.page.getByRole("heading", {
        exact: true,
        level: 1,
        name: DASHBOARD_HEADING,
      })
    ).toBeVisible();
  } finally {
    await launched.cleanup();
    removeDirs([userDataDir, ...homes.dirs]);
  }
});

function createHarnessHomes(): {
  env: Record<string, string>;
  dirs: string[];
} {
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-tour-claude-")
  );
  const codexHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-tour-codex-")
  );
  return {
    env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
    dirs: [claudeHome, codexHome],
  };
}

function removeDirs(dirs: string[]): void {
  for (const dir of dirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function seedOnboardedProfile(
  prefix: string,
  env: Record<string, string>,
  {
    markOnboarded = true,
    markTourSeen = true,
  }: { markOnboarded?: boolean; markTourSeen?: boolean } = {}
): Promise<string> {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const first = await launchDesktopApp({
    userDataDir,
    keepUserDataDir: true,
    env,
  });
  try {
    await waitForBranchesSchema(userDataDir);
    await gotoNav(first.page, "dashboard");
    const seedKeys = [
      ...(markOnboarded ? [dashboardOnboardedStorageKey] : []),
      ...(markTourSeen ? [dashboardTourSeenStorageKey] : []),
    ];
    await first.page.evaluate((keys) => {
      for (const key of keys) {
        localStorage.setItem(key, "1");
      }
    }, seedKeys);
  } finally {
    await first.cleanup();
  }
  return userDataDir;
}

async function openTour(page: Page): Promise<void> {
  await gotoNav(page, "dashboard");
  await expect(
    page.getByRole("heading", {
      exact: true,
      level: 1,
      name: DASHBOARD_HEADING,
    })
  ).toBeVisible({ timeout: STEP_BUDGET_MS });
  await expectStep(page, CANONICAL_STEP_TITLES.stats, ARM_BUDGET_MS);
}

async function expectStep(
  page: Page,
  title: string,
  timeout: number = STEP_BUDGET_MS
): Promise<void> {
  const step = page.getByRole("dialog", { name: title });
  await expect(step).toBeVisible({ timeout });
  await expect(step).toHaveCount(1);
}

async function advanceTo(page: Page, title: string): Promise<void> {
  await page.getByRole("button", { name: "Next" }).click();
  await expectStep(page, title);
}
