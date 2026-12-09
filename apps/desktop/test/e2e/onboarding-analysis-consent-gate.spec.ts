import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { serializeOnboardingState } from "@repo/api/src/types/onboarding-persistence.ts";
import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase.ts";
import { DESKTOP_WELCOME_CTA_LABEL } from "@repo/app/onboarding/components/guided-onboarding-welcome-copy.ts";
import { harnessDisplayLabel } from "@repo/app/onboarding/lib/harness-display-label.ts";
import { Harness } from "@repo/lib/harness/types.ts";
import {
  dashboardOnboardedStorageKey,
  dashboardTourSeenStorageKey,
  desktopGuestGuidedOnboardingStorageKey,
} from "../../src/renderer/components/dashboard/dashboard-storage-keys";
import type { DesktopApi } from "../../src/renderer/types/desktop-api";
import {
  gotoNav,
  launchDesktopApp,
  seedDesktopSettings,
} from "./helpers/desktop-app";
import { seedClaudeTranscripts } from "./helpers/seed";
import {
  countHarnessSessionRows,
  SeedHarness,
} from "./helpers/seed-harness-sessions-db";

const WELCOME_HEADING = "Discover how you (and your team) build with AI.";
const START_BUTTON = DESKTOP_WELCOME_CTA_LABEL;
const SESSION_DISCOVERY_EYEBROW = "Session discovery";
const CONTINUE_BUTTON = "Continue";
const CONSENT_SOURCES_LINE =
  "Only your Claude Code, Codex, Cursor, Copilot, and OpenCode sessions are analyzed.";
const UNCOUNTED_SOURCE_LABEL = harnessDisplayLabel(Harness.Cursor);
const SWITCHED_OFF_SOURCE_LABEL = harnessDisplayLabel(Harness.Copilot);
const COLLECT_COPILOT_SETTING_KEY = "collectCopilotEnabled";

const MISSING_SESSIONS_TABLE = "no such table: sessions";

const STEP_BUDGET_MS = 30_000;
const LAUNCH_BUDGET_MS = 120_000;
const IMPORT_BUDGET_MS = 180_000;
const GATE_HELD_MS = 8000;
const GATE_HELD_POLL_MS = 250;

const SEEDED_TRANSCRIPTS = 40;
const TRANSCRIPT_PADDING = "seeded consent-gate corpus. ".repeat(80);

test("ISS-10950: the boot import waits for Welcome Start, not for a sync choice", async () => {
  test.setTimeout(600_000);

  const homes = createHarnessHomes();
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-onboarding-consent-gate-")
  );

  try {
    seedClaudeTranscripts(homes.claudeHome, transcripts(SEEDED_TRANSCRIPTS));
    await seedUnconsentedGuestProfile(userDataDir, homes.env);

    const launched = await launchDesktopApp({
      beforeLaunch: (dir) => {
        seedUnansweredConsent(dir);
        seedDesktopSettings(dir, { [COLLECT_COPILOT_SETTING_KEY]: false });
      },
      env: homes.env,
      keepFirstRunState: true,
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await gotoNav(launched.page, "dashboard");
      await expect(
        launched.page.getByRole("heading", { name: WELCOME_HEADING })
      ).toBeVisible({
        timeout: LAUNCH_BUDGET_MS,
      });

      await expect(launched.page.getByRole("dialog")).toContainText(
        CONSENT_SOURCES_LINE
      );

      await expect(launched.page.getByRole("progressbar")).toHaveCount(0);
      await expectStoreHeldEmpty(launched.page, userDataDir);

      await launched.page
        .getByRole("button", { name: START_BUTTON })
        .click({ timeout: STEP_BUDGET_MS });
      await expect(
        launched.page.getByText(SESSION_DISCOVERY_EYEBROW)
      ).toBeVisible({ timeout: STEP_BUDGET_MS });
      await expect(
        launched.page
          .getByRole("dialog")
          .getByRole("radio", { name: "Off", exact: true })
      ).toHaveCount(0);

      await expect
        .poll(() =>
          launched.page.evaluate(
            async () =>
              (await (window.desktopApi as DesktopApi).getAgentMonitorUrl())
                .ready
          )
        )
        .toBe(true);

      await expect
        .poll(() => readCodexConfig(homes.codexHome), {
          timeout: STEP_BUDGET_MS,
        })
        .toContain("[otel]");
      await expectGuestMeshRuntimeActive(launched.page, userDataDir);

      await expect(async () => {
        expect(await claudeRows(userDataDir)).toBeGreaterThan(0);
      }).toPass({ timeout: IMPORT_BUDGET_MS });
      await expect(launched.page.getByRole("progressbar").first()).toBeVisible({
        timeout: STEP_BUDGET_MS,
      });

      const dialog = launched.page.getByRole("dialog");
      await expect(
        dialog.getByText(harnessDisplayLabel(Harness.Claude), { exact: true })
      ).toBeVisible({ timeout: STEP_BUDGET_MS });
      await expect(
        dialog.getByText(UNCOUNTED_SOURCE_LABEL, { exact: true })
      ).toHaveCount(0);
      await expect(
        dialog.getByText(SWITCHED_OFF_SOURCE_LABEL, { exact: true })
      ).toHaveCount(0);

      await expect(
        launched.page
          .getByRole("dialog")
          .getByRole("button", { name: CONTINUE_BUTTON, exact: true })
      ).toBeEnabled({ timeout: STEP_BUDGET_MS });
      expect(
        await launched.page.evaluate(() =>
          (window.desktopApi as DesktopApi).getSyncConsentRecord()
        )
      ).toMatchObject({ tier: null });
    } finally {
      await launched.cleanup();
    }
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
    removeDirs([homes.claudeHome, homes.codexHome]);
  }
});

async function expectStoreHeldEmpty(
  page: Page,
  userDataDir: string
): Promise<void> {
  const deadline = Date.now() + GATE_HELD_MS;
  do {
    expect(await claudeRows(userDataDir)).toBe(0);
    expect(
      await page.evaluate(() =>
        (window.desktopApi as DesktopApi).getAgentMonitorUrl()
      )
    ).toMatchObject({ ready: false });
    await page.waitForTimeout(GATE_HELD_POLL_MS);
  } while (Date.now() < deadline);
}

async function claudeRows(userDataDir: string): Promise<number> {
  try {
    return await countHarnessSessionRows(userDataDir, SeedHarness.Claude);
  } catch (error) {
    if (isMissingSessionsTable(error)) {
      return 0;
    }
    throw error;
  }
}

function isMissingSessionsTable(error: unknown): boolean {
  for (let cursor = error; cursor instanceof Error; cursor = cursor.cause) {
    if (cursor.message.includes(MISSING_SESSIONS_TABLE)) {
      return true;
    }
  }
  return false;
}

function seedUnansweredConsent(userDataDir: string): void {
  seedDesktopSettings(userDataDir, { syncObservabilityTier: null });
}

async function seedUnconsentedGuestProfile(
  userDataDir: string,
  env: Record<string, string>,
  restoreDiscovery = false
): Promise<void> {
  const first = await launchDesktopApp({
    beforeLaunch: seedUnansweredConsent,
    env,
    keepFirstRunState: true,
    keepUserDataDir: true,
    userDataDir,
  });
  try {
    await gotoNav(first.page, "dashboard");
    await seedTourSeen(first.page);
    if (restoreDiscovery) {
      await first.page.evaluate(
        ([key, value]) => localStorage.setItem(key, value),
        [
          desktopGuestGuidedOnboardingStorageKey,
          JSON.stringify({
            revision: 1,
            state: serializeOnboardingState({
              phase: OnboardingPhase.SessionDiscovery,
              history: [OnboardingPhase.Welcome],
              accountProvider: null,
              organizationEstablished: false,
              resuming: false,
            }),
          }),
        ]
      );
    }
  } finally {
    await first.cleanup();
  }
}

function seedTourSeen(page: Page): Promise<void> {
  return page.evaluate(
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
}

function createHarnessHomes(): {
  claudeHome: string;
  codexHome: string;
  env: Record<string, string>;
} {
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-consent-gate-claude-")
  );
  const codexHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-consent-gate-codex-")
  );
  return {
    claudeHome,
    codexHome,
    env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
  };
}

function removeDirs(dirs: string[]): void {
  for (const dir of dirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function transcripts(
  count: number
): { sessionId: string; slug: string; userText: string }[] {
  return Array.from({ length: count }, (_unused, index) => ({
    sessionId: `iss10950-consent-gate-${index}`,
    slug: `iss10950-consent-gate-${index}`,
    userText: `consent gate ${index}: ${TRANSCRIPT_PADDING}`,
  }));
}

function readCodexConfig(codexHome: string): string {
  const file = path.join(codexHome, "config.toml");
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
}

test("ISS-12523: an interrupted discovery run resumes at discovery and imports with the sync choice unset", async () => {
  test.setTimeout(600_000);
  const homes = createHarnessHomes();
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-restored-consent-gate-")
  );
  try {
    seedClaudeTranscripts(homes.claudeHome, transcripts(2));
    await seedUnconsentedGuestProfile(userDataDir, homes.env, true);
    const launched = await launchDesktopApp({
      beforeLaunch: (dir) =>
        seedDesktopSettings(dir, {
          syncObservabilityTier: null,
          sessionAnalysisAgreed: true,
        }),
      env: homes.env,
      keepFirstRunState: true,
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await gotoNav(launched.page, "dashboard");
      await expect(
        launched.page.getByText(SESSION_DISCOVERY_EYEBROW)
      ).toBeVisible({ timeout: LAUNCH_BUDGET_MS });
      await expect(
        launched.page
          .getByRole("dialog")
          .getByRole("radio", { name: "Off", exact: true })
      ).toHaveCount(0);
      await expect(async () =>
        expect(await claudeRows(userDataDir)).toBeGreaterThan(0)
      ).toPass({ timeout: IMPORT_BUDGET_MS });
      const record = await launched.page.evaluate(
        (key) => JSON.parse(localStorage.getItem(key) ?? "null"),
        desktopGuestGuidedOnboardingStorageKey
      );
      expect(
        await launched.page.evaluate(() =>
          (window.desktopApi as DesktopApi).getSyncConsentRecord()
        )
      ).toMatchObject({ tier: null });
      expect(record).toMatchObject({
        revision: 1,
        state: {
          phase: OnboardingPhase.SessionDiscovery,
          history: [OnboardingPhase.Welcome],
        },
      });
    } finally {
      await launched.cleanup();
    }
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
    removeDirs([homes.claudeHome, homes.codexHome]);
  }
});

async function expectGuestMeshRuntimeActive(
  page: Page,
  userDataDir: string
): Promise<void> {
  const { url } = await page.evaluate(() =>
    (window.desktopApi as DesktopApi).getAgentMonitorUrl()
  );
  if (!url) {
    throw new Error("Expected the consent-released hook listener URL");
  }
  const localToken = fs
    .readFileSync(path.join(userDataDir, "session-mesh", "local-token"), "utf8")
    .trim();
  const response = await fetch(new URL("/api/session-mesh/hook", url), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-session-mesh-token": localToken,
    },
    body: JSON.stringify({
      harness: Harness.Claude,
      hook_type: "SessionStart",
      data: { session_id: "consent-gate-mesh" },
    }),
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true, awaitContext: false });
}
