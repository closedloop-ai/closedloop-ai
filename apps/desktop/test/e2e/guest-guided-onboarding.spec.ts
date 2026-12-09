import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron, expect, test } from "@playwright/test";
import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase.ts";
import { DESKTOP_WELCOME_CTA_LABEL } from "@repo/app/onboarding/components/guided-onboarding-welcome-copy.ts";
import { DEFAULT_WEB_ORIGIN } from "@repo/app/onboarding/lib/legal-links.ts";
import { LEGAL_PRIVACY_PATH } from "@repo/app/shared/lib/legal-links.ts";
import {
  dashboardOnboardedStorageKey,
  dashboardTourSeenStorageKey,
  desktopGuestGuidedOnboardingStorageKey,
} from "../../src/renderer/components/dashboard/dashboard-storage-keys";
import { gotoNav, launchDesktopApp } from "./helpers/desktop-app";
import { launchElectronOrExplain } from "./helpers/electron-launch-attribution";
import {
  installOpenExternalSpy,
  openedUrls,
} from "./helpers/open-external-spy";
import { seedClaudeTranscripts } from "./helpers/seed";

const WELCOME_HEADING = "Discover how you (and your team) build with AI.";
const SESSION_DISCOVERY_EYEBROW = "Session discovery";
const ACCOUNT_EYEBROW = "Create your account";
const CONTINUE_BUTTON = "Continue";
const PERSISTED_ACCOUNT_PHASE = new RegExp(
  `"phase"\\s*:\\s*"${OnboardingPhase.Account}"`
);
const STEP_BUDGET_MS = 30_000;
const EXPECTED_DESKTOP_PRIVACY_HREF = `${DEFAULT_WEB_ORIGIN}${LEGAL_PRIVACY_PATH}`;
const PRIVACY_LINK_NAME = "Full Privacy Policy";

test("ISS-10195: a signed-out guest reaches the guided onboarding modal, whose privacy link (ISS-11397) opens externally", async () => {
  test.setTimeout(240_000);

  const homes = createHarnessHomes();
  const userDataDir = await seedGuestProfile(
    "desktop-guest-guided-onboarding-",
    homes.env
  );
  const launched = await launchDesktopApp({
    env: homes.env,
    keepFirstRunState: true,
    userDataDir,
  });

  try {
    await gotoNav(launched.page, "dashboard");

    await expect(
      launched.page.getByRole("heading", { name: WELCOME_HEADING })
    ).toBeVisible({
      timeout: STEP_BUDGET_MS,
    });
    await expect(
      launched.page.getByRole("button", { name: DESKTOP_WELCOME_CTA_LABEL })
    ).toBeVisible({ timeout: STEP_BUDGET_MS });

    await installOpenExternalSpy(launched.app);
    const privacyLink = launched.page.getByRole("link", {
      name: PRIVACY_LINK_NAME,
    });
    await expect(privacyLink).toBeVisible({ timeout: STEP_BUDGET_MS });
    await expect(privacyLink).toHaveAttribute(
      "href",
      EXPECTED_DESKTOP_PRIVACY_HREF
    );

    await privacyLink.click();
    await expect
      .poll(() => openedUrls(launched.app), { timeout: 10_000 })
      .toContain(EXPECTED_DESKTOP_PRIVACY_HREF);

    await launched.page
      .getByRole("button", { name: DESKTOP_WELCOME_CTA_LABEL })
      .click();
    await expect(
      launched.page.getByRole("heading", { name: WELCOME_HEADING })
    ).toBeHidden({
      timeout: STEP_BUDGET_MS,
    });
    const stored = await launched.page.evaluate(
      (key) => localStorage.getItem(key),
      desktopGuestGuidedOnboardingStorageKey
    );
    expect(stored).not.toBeNull();
  } finally {
    await launched.cleanup();
    fs.rmSync(userDataDir, { recursive: true, force: true });
    removeDirs(homes.dirs);
  }
});

test("ISS-10195: a signed-out guest's started run resumes across a relaunch", async () => {
  test.setTimeout(300_000);

  const homes = createHarnessHomes();
  const userDataDir = await seedGuestProfile(
    "desktop-guest-guided-resume-",
    homes.env
  );

  try {
    const first = await launchDesktopApp({
      env: homes.env,
      keepFirstRunState: true,
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await gotoNav(first.page, "dashboard");
      await first.page
        .getByRole("button", { name: DESKTOP_WELCOME_CTA_LABEL })
        .click({ timeout: STEP_BUDGET_MS });
      await expect(first.page.getByText(SESSION_DISCOVERY_EYEBROW)).toBeVisible(
        { timeout: STEP_BUDGET_MS }
      );
    } finally {
      await first.cleanup();
    }

    const second = await launchDesktopApp({
      env: homes.env,
      keepFirstRunState: true,
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await gotoNav(second.page, "dashboard");
      await expect(
        second.page.getByText(SESSION_DISCOVERY_EYEBROW)
      ).toBeVisible({ timeout: STEP_BUDGET_MS });
      await expect(
        second.page.getByRole("heading", { name: WELCOME_HEADING })
      ).toBeHidden({
        timeout: STEP_BUDGET_MS,
      });
    } finally {
      await second.cleanup();
    }
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
    removeDirs(homes.dirs);
  }
});

test("ISS-10539: a guest's Continue advances off Session Discovery", async () => {
  test.setTimeout(240_000);

  const homes = createHarnessHomes();
  seedClaudeTranscripts(homes.env.CLAUDE_HOME, [
    { sessionId: "iss-10539-a", slug: "iss-10539-a" },
    { sessionId: "iss-10539-b", slug: "iss-10539-b" },
    { sessionId: "iss-10539-c", slug: "iss-10539-c" },
  ]);
  const userDataDir = await seedGuestProfile(
    "desktop-guest-guided-continue-",
    homes.env
  );
  const launched = await launchDesktopApp({
    env: homes.env,
    keepFirstRunState: true,
    userDataDir,
  });

  try {
    await gotoNav(launched.page, "dashboard");
    await launched.page
      .getByRole("button", { name: DESKTOP_WELCOME_CTA_LABEL })
      .click({ timeout: STEP_BUDGET_MS });
    await expect(
      launched.page.getByText(SESSION_DISCOVERY_EYEBROW)
    ).toBeVisible({ timeout: STEP_BUDGET_MS });

    await launched.page
      .getByRole("button", { name: CONTINUE_BUTTON })
      .click({ timeout: STEP_BUDGET_MS });

    await expect(launched.page.getByText(ACCOUNT_EYEBROW)).toBeVisible({
      timeout: STEP_BUDGET_MS,
    });
    await expect(launched.page.getByText(SESSION_DISCOVERY_EYEBROW)).toBeHidden(
      { timeout: STEP_BUDGET_MS }
    );

    await launched.app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(1024, 768);
    });
    for (const name of ["Sign in", "Skip for now"]) {
      const action = launched.page.getByRole("button", { name, exact: true });
      await expect(action).toBeInViewport({ ratio: 1 });
      await expect(
        action.locator(`xpath=ancestor::*[contains(@class,"overflow-y-auto")]`)
      ).toHaveCount(0);
      await action.click({ trial: true });
    }
    const emailCta = launched.page.getByRole("button", {
      name: "Create account with email",
      exact: true,
    });
    await expect(emailCta).toBeVisible();
    await expect(
      emailCta.locator('xpath=ancestor::*[contains(@class,"overflow-y-auto")]')
    ).not.toHaveCount(0);

    await launched.page.screenshot({
      path: test.info().outputPath("account-controls.png"),
    });

    await launched.app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(900, 620);
    });
    for (const name of ["Sign in", "Skip for now"]) {
      const action = launched.page.getByRole("button", { name, exact: true });
      await expect(action).toBeInViewport({ ratio: 1 });
      await action.click({ trial: true });
    }

    await expect
      .poll(
        () =>
          launched.page.evaluate(
            (key) => localStorage.getItem(key),
            desktopGuestGuidedOnboardingStorageKey
          ),
        { timeout: STEP_BUDGET_MS }
      )
      .toMatch(PERSISTED_ACCOUNT_PHASE);
  } finally {
    await launched.cleanup();
    fs.rmSync(userDataDir, { recursive: true, force: true });
    removeDirs(homes.dirs);
  }
});

function createHarnessHomes(): {
  env: Record<string, string>;
  dirs: string[];
} {
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-guest-guided-claude-")
  );
  const codexHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-guest-guided-codex-")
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
      ([tourSeenKey, guestRunKey, onboardedKey]) => {
        localStorage.setItem(tourSeenKey, "1");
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

test("ISS-10539: measured zero advances only after the producer starts a pass", async () => {
  test.setTimeout(240_000);
  const homes = createHarnessHomes();
  const userDataDir = await seedGuestProfile(
    "desktop-guest-measured-zero-",
    homes.env
  );
  const preload = fileURLToPath(
    new URL(
      "./helpers/onboarding-discovery-lifecycle-preload.cjs",
      import.meta.url
    )
  );
  const launched = await launchDesktopApp({
    env: homes.env,
    keepFirstRunState: true,
    userDataDir,
    launchElectron: (options) =>
      launchElectronOrExplain(
        {
          ...options,
          args: ["-r", preload, ...(options?.args ?? [])],
        },
        (prepared) => electron.launch(prepared)
      ),
  });
  try {
    await gotoNav(launched.page, "dashboard");
    await launched.page
      .getByRole("button", { name: DESKTOP_WELCOME_CTA_LABEL })
      .click({ timeout: STEP_BUDGET_MS });
    const dialog = launched.page.getByRole("dialog");
    await expect(dialog.getByText("950 found · 0 analyzed")).toBeVisible({
      timeout: STEP_BUDGET_MS,
    });
    await expect(
      dialog.getByRole("progressbar", { name: "Overall import progress" })
    ).toHaveAttribute("aria-valuenow", "0");
    const next = dialog.getByRole("button", { name: "Continue", exact: true });
    await expect(next).toBeDisabled();
    await launched.app.evaluate(() => {
      const gate: { started: boolean } | undefined = Reflect.get(
        globalThis,
        "__clE2eOnboardingDiscovery"
      );
      if (!gate) {
        throw new Error("onboarding lifecycle preload was not installed");
      }
      gate.started = true;
    });
    await expect(next).toBeEnabled({ timeout: STEP_BUDGET_MS });
    await expect(dialog.getByText("950 found · 0 analyzed")).toBeVisible();
    await next.click();
    await expect(
      dialog.getByRole("button", { name: "Continue with GitHub" })
    ).toBeVisible({ timeout: STEP_BUDGET_MS });
    await expect(dialog.getByText(SESSION_DISCOVERY_EYEBROW)).toBeHidden();
    expect(launched.pageErrors).toEqual([]);
  } finally {
    await launched.cleanup();
    fs.rmSync(userDataDir, { recursive: true, force: true });
    removeDirs(homes.dirs);
  }
});
