import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Locator, test } from "@playwright/test";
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

const SYNC_POLICY_EYEBROW = "Your data, your choice";
const CONTINUE_BUTTON = "Continue";
const STEP_BUDGET_MS = 30_000;
const CONSTRAINED_CONTENT_SIZE = { height: 620, width: 900 };
const SYNC_STEP_RUN_HISTORY = [
  OnboardingPhase.Welcome,
  OnboardingPhase.SessionDiscovery,
  OnboardingPhase.Account,
  OnboardingPhase.CreateOrganization,
];
const EDGE_TOLERANCE_PX = 1;

test("ISS-10885: the onboarding action row never overlaps the scroll region", async () => {
  test.setTimeout(240_000);

  const homes = createHarnessHomes();
  const userDataDir = await seedGuestProfile(
    "desktop-onboarding-action-row-",
    homes.env
  );
  const launched = await launchDesktopApp({
    env: homes.env,
    keepFirstRunState: true,
    userDataDir,
  });

  try {
    await gotoNav(launched.page, "dashboard");
    await expect(launched.page.getByText(SYNC_POLICY_EYEBROW)).toBeVisible({
      timeout: STEP_BUDGET_MS,
    });

    await launched.app.evaluate(({ BrowserWindow }, size) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(size.width, size.height);
    }, CONSTRAINED_CONTENT_SIZE);

    const geometry = await measureStepFrame(
      launched.page.getByRole("button", { name: CONTINUE_BUTTON })
    );

    expect(geometry.scrollHeight).toBeGreaterThan(geometry.clientHeight);
    expect(geometry.scrollTop).toBe(0);
    expect(geometry.rowTop).toBeGreaterThanOrEqual(
      geometry.scrollBottom - EDGE_TOLERANCE_PX
    );
  } finally {
    await launched.cleanup();
    fs.rmSync(userDataDir, { recursive: true, force: true });
    removeDirs(homes.dirs);
  }
});

type StepFrameGeometry = {
  clientHeight: number;
  rowTop: number;
  scrollBottom: number;
  scrollHeight: number;
  scrollTop: number;
};

async function measureStepFrame(
  continueButton: Locator
): Promise<StepFrameGeometry> {
  return await continueButton.evaluate((button) => {
    const actionRow = button.parentElement;
    const scroll = actionRow?.previousElementSibling as HTMLElement | null;
    if (!(actionRow && scroll)) {
      throw new Error(
        "step rendered without an action row and a scroll region"
      );
    }
    scroll.scrollTop = 0;
    const rowBox = actionRow.getBoundingClientRect();
    const scrollBox = scroll.getBoundingClientRect();
    return {
      clientHeight: scroll.clientHeight,
      rowTop: rowBox.top,
      scrollBottom: scrollBox.bottom,
      scrollHeight: scroll.scrollHeight,
      scrollTop: scroll.scrollTop,
    };
  });
}

function createHarnessHomes(): {
  dirs: string[];
  env: Record<string, string>;
} {
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-action-row-claude-")
  );
  const codexHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-action-row-codex-")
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

async function seedGuestProfile(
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
          revision: SYNC_STEP_RUN_HISTORY.length,
          state: serializeOnboardingState({
            ...createInitialOnboardingState(),
            history: SYNC_STEP_RUN_HISTORY,
            organizationEstablished: true,
            phase: OnboardingPhase.SyncPolicy,
          }),
        }),
      ]
    );
  } finally {
    await first.cleanup();
  }
  return userDataDir;
}
