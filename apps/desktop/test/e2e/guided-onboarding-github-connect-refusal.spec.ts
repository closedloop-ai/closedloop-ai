import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { serializeOnboardingState } from "@repo/api/src/types/onboarding-persistence.ts";
import {
  createInitialOnboardingState,
  OnboardingPhase,
} from "@repo/api/src/types/onboarding-phase.ts";
import {
  dashboardOnboardedStorageKey,
  dashboardTourSeenStorageKey,
  desktopGuestGuidedOnboardingStorageKey,
} from "../../src/renderer/components/dashboard/dashboard-storage-keys";
import { gotoNav, launchDesktopApp } from "./helpers/desktop-app";
import {
  GitHubConnectLegGateMode,
  readGitHubConnectLegCounter,
} from "./helpers/github-connect-leg-gate";

const CONNECT_CTA_LABEL = "Continue with GitHub";
const STEP_HEADING = "Connect GitHub to finish setup";
const SIGN_IN_LEG_MESSAGE = "GitHub sign-up was not completed. Try again.";

const STEP_BUDGET_MS = 30_000;

const GITHUB_STEP_RUN_HISTORY = [
  OnboardingPhase.Welcome,
  OnboardingPhase.SessionDiscovery,
  OnboardingPhase.Account,
  OnboardingPhase.CreateOrganization,
  OnboardingPhase.SyncPolicy,
  OnboardingPhase.InviteTeam,
];

test("ISS-10990: a refused connect handoff is reported on the onboarding GitHub step", async () => {
  test.setTimeout(240_000);

  const homes = createHarnessHomes();
  const userDataDir = await seedGuestProfileOnGitHubStep(
    "desktop-onboarding-github-refusal-",
    homes.env
  );
  const { app, page, pageErrors, cleanup } = await launchDesktopApp({
    env: homes.env,
    githubConnectLegGate: GitHubConnectLegGateMode.SignInRejects,
    keepFirstRunState: true,
    userDataDir,
  });

  try {
    await gotoNav(page, "dashboard");

    await expect(page.getByRole("heading", { name: STEP_HEADING })).toBeVisible(
      {
        timeout: STEP_BUDGET_MS,
      }
    );
    const connect = page
      .getByRole("button", { exact: true, name: CONNECT_CTA_LABEL })
      .first();
    await expect(connect).toBeVisible({ timeout: STEP_BUDGET_MS });

    await expect(page.getByRole("alert")).toHaveCount(0);

    await connect.click();

    const alert = page.getByRole("alert");
    await expect(alert).toBeVisible({ timeout: STEP_BUDGET_MS });
    await expect(alert).toHaveText(SIGN_IN_LEG_MESSAGE);

    expect(
      await readGitHubConnectLegCounter(app, "signInsRejected")
    ).toBeGreaterThan(0);

    await expect(connect).toBeEnabled();

    await page
      .getByRole("button", { name: "Skip for now", exact: true })
      .click();
    await expect(page.getByRole("heading", { name: STEP_HEADING })).toHaveCount(
      0
    );
    expect(pageErrors).toEqual([]);
  } finally {
    await cleanup();
    fs.rmSync(userDataDir, { force: true, recursive: true });
    removeDirs(homes.dirs);
  }
});

function createHarnessHomes(): {
  dirs: string[];
  env: Record<string, string>;
} {
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-onboarding-github-claude-")
  );
  const codexHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-onboarding-github-codex-")
  );
  return {
    dirs: [claudeHome, codexHome],
    env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
  };
}

function removeDirs(dirs: string[]): void {
  for (const dir of dirs) {
    fs.rmSync(dir, { force: true, recursive: true });
  }
}

async function seedGuestProfileOnGitHubStep(
  prefix: string,
  env: Record<string, string>
): Promise<string> {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const first = await launchDesktopApp({
    env,
    keepFirstRunState: true,
    keepUserDataDir: true,
    userDataDir,
  });
  try {
    await gotoNav(first.page, "dashboard");
    await first.page.evaluate(
      ([tourSeenKey, guestRunKey, onboardedKey, guestRun]) => {
        localStorage.setItem(tourSeenKey, "1");
        localStorage.removeItem(onboardedKey);
        localStorage.setItem(guestRunKey, guestRun);
      },
      [
        dashboardTourSeenStorageKey,
        desktopGuestGuidedOnboardingStorageKey,
        dashboardOnboardedStorageKey,
        JSON.stringify({
          revision: GITHUB_STEP_RUN_HISTORY.length,
          state: serializeOnboardingState({
            ...createInitialOnboardingState(),
            history: GITHUB_STEP_RUN_HISTORY,
            organizationEstablished: true,
            phase: OnboardingPhase.ConnectGitHub,
          }),
        }),
      ]
    );
  } finally {
    await first.cleanup();
  }
  return userDataDir;
}
