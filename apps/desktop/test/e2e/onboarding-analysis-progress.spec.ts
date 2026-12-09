import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { DESKTOP_WELCOME_CTA_LABEL } from "@repo/app/onboarding/components/guided-onboarding-welcome-copy.ts";
import { ONBOARDING_SOURCE_RATIO_UNAVAILABLE_FLAG_KEY } from "../../../../packages/api/src/types/onboarding-source-ratio-unavailable-flag";
import {
  dashboardOnboardedStorageKey,
  dashboardTourSeenStorageKey,
  desktopGuestGuidedOnboardingStorageKey,
} from "../../src/renderer/components/dashboard/dashboard-storage-keys";
import {
  gotoNav,
  launchDesktopApp,
  seedDesktopFeatureFlags,
} from "./helpers/desktop-app";
import { setImportPaused } from "./helpers/import-pause";
import { seedClaudeTranscripts } from "./helpers/seed";
import {
  countHarnessSessionRows,
  SeedHarness,
  seedHarnessSessionSurplus,
} from "./helpers/seed-harness-sessions-db";

const SESSION_DISCOVERY_EYEBROW = "Session discovery";

const OVERALL_BAR_LABEL = "Overall import progress";
const CLAUDE_BAR_LABEL = "Claude Code import progress";
const INDETERMINATE_HATCH = ".progress-hatch";

const WHOLE_PERCENT_CAPTION = /^\d+%$/;

const FOUND_WITH_ANALYZED_STATED = /^([\d,]+) found\s*·\s*([\d,]+) analyzed$/;

const PAUSED_INDICATOR = '[data-paused="true"]';

const IMPORTED_TRANSCRIPTS = 30;
const PENDING_TRANSCRIPTS = 150;
const STORE_SURPLUS_ROWS = 400;

const TRANSCRIPT_PADDING = "seeded onboarding corpus. ".repeat(160);

const STEP_BUDGET_MS = 30_000;
const IMPORT_SETTLE_BUDGET_MS = 180_000;
const PROGRESS_BUDGET_MS = 60_000;

test("ISS-10624: session discovery states a real byte percentage when the analyzed read is withdrawn", async () => {
  test.setTimeout(600_000);

  const homes = createHarnessHomes();
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-onboarding-analysis-progress-")
  );

  try {
    seedClaudeTranscripts(
      homes.claudeHome,
      transcripts("imported", IMPORTED_TRANSCRIPTS)
    );
    await seedGuestProfileWithImportedCorpus(userDataDir, homes.env);

    seedClaudeTranscripts(
      homes.claudeHome,
      transcripts("pending", PENDING_TRANSCRIPTS)
    );
    await seedHarnessSessionSurplus(userDataDir, {
      count: STORE_SURPLUS_ROWS,
      harness: SeedHarness.Claude,
      idPrefix: "iss10624-pruned-transcript-session-",
    });

    const launched = await launchDesktopApp({
      env: homes.env,
      keepFirstRunState: true,
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await gotoNav(launched.page, "dashboard");

      await setImportPaused(launched.page, true);

      await launched.page
        .getByRole("button", { name: DESKTOP_WELCOME_CTA_LABEL })
        .click({ timeout: STEP_BUDGET_MS });
      await expect(
        launched.page.getByText(SESSION_DISCOVERY_EYEBROW)
      ).toBeVisible({ timeout: STEP_BUDGET_MS });

      const overallBar = launched.page.getByRole("progressbar", {
        name: OVERALL_BAR_LABEL,
      });
      await expect(overallBar).toBeVisible({ timeout: STEP_BUDGET_MS });

      let percent = 0;
      await expect(async () => {
        const stated = await overallBar.getAttribute("aria-valuenow");
        expect(stated).not.toBeNull();
        const value = Number(stated);
        expect(Number.isInteger(value)).toBe(true);
        expect(value).toBeGreaterThan(0);
        expect(value).toBeLessThan(100);
        percent = value;
      }).toPass({ timeout: PROGRESS_BUDGET_MS });

      await expect(overallBar.locator(INDETERMINATE_HATCH)).toHaveCount(0);

      const caption = overallBar
        .locator("xpath=following-sibling::div[1]/span[1]")
        .first();
      await expect(caption).toHaveText(WHOLE_PERCENT_CAPTION);
      await expect(caption).toHaveText(`${percent}%`);

      const claudeBar = launched.page.getByRole("progressbar", {
        name: CLAUDE_BAR_LABEL,
      });
      const claudeStatus = claudeBar
        .locator("xpath=following-sibling::span[1]")
        .first();
      await expect(claudeStatus).toHaveText(FOUND_WITH_ANALYZED_STATED);
      const stated = FOUND_WITH_ANALYZED_STATED.exec(
        (await claudeStatus.textContent()) ?? ""
      );
      expect(stated).not.toBeNull();
      const [statedFound, statedAnalyzed] = [stated?.[1], stated?.[2]].map(
        (group) => Number((group ?? "").replaceAll(",", ""))
      );
      expect(statedAnalyzed).toBeGreaterThan(statedFound);

      await expect(claudeBar.locator(PAUSED_INDICATOR)).toHaveCount(1);
      await expect(claudeBar.locator(INDETERMINATE_HATCH)).toHaveCount(1);
    } finally {
      await launched.cleanup();
    }
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
    removeDirs([homes.claudeHome, homes.codexHome]);
  }
});

const CLAUDE_BAR_RATIO_UNAVAILABLE_LABEL = "Claude Code percentage unavailable";

const FOUND_ANALYZED_AND_RATIO_WITHHELD =
  /^([\d,]+) found\s*·\s*([\d,]+) analyzed\s*·\s*Percentage unavailable$/;

const WITHHELD_GLYPH = "svg.lucide-circle-slash";

test("ISS-10961: the overshot source row SAYS its percentage is unavailable once the gate is open", async () => {
  test.setTimeout(600_000);

  const openTheGate = (dir: string) => {
    seedDesktopFeatureFlags(dir, {
      [ONBOARDING_SOURCE_RATIO_UNAVAILABLE_FLAG_KEY]: true,
    });
  };

  const homes = createHarnessHomes();
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-onboarding-ratio-unavailable-")
  );

  try {
    seedClaudeTranscripts(
      homes.claudeHome,
      transcripts("imported", IMPORTED_TRANSCRIPTS)
    );
    await seedGuestProfileWithImportedCorpus(
      userDataDir,
      homes.env,
      openTheGate
    );
    seedClaudeTranscripts(
      homes.claudeHome,
      transcripts("pending", PENDING_TRANSCRIPTS)
    );
    await seedHarnessSessionSurplus(userDataDir, {
      count: STORE_SURPLUS_ROWS,
      harness: SeedHarness.Claude,
      idPrefix: "iss10961-pruned-transcript-session-",
    });

    const launched = await launchDesktopApp({
      beforeLaunch: openTheGate,
      env: homes.env,
      keepFirstRunState: true,
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await gotoNav(launched.page, "dashboard");
      await setImportPaused(launched.page, true);
      await launched.page
        .getByRole("button", { name: DESKTOP_WELCOME_CTA_LABEL })
        .click({ timeout: STEP_BUDGET_MS });
      await expect(
        launched.page.getByText(SESSION_DISCOVERY_EYEBROW)
      ).toBeVisible({ timeout: STEP_BUDGET_MS });

      const claudeBar = launched.page.getByRole("progressbar", {
        name: CLAUDE_BAR_RATIO_UNAVAILABLE_LABEL,
      });
      await expect(claudeBar).toBeVisible({ timeout: PROGRESS_BUDGET_MS });
      await expect(
        launched.page.getByRole("progressbar", { name: CLAUDE_BAR_LABEL })
      ).toHaveCount(0);

      const claudeStatus = claudeBar
        .locator("xpath=following-sibling::span[1]")
        .first();
      await expect(claudeStatus).toHaveText(FOUND_ANALYZED_AND_RATIO_WITHHELD);
      const stated = FOUND_ANALYZED_AND_RATIO_WITHHELD.exec(
        (await claudeStatus.textContent()) ?? ""
      );
      expect(stated).not.toBeNull();
      const [statedFound, statedAnalyzed] = [stated?.[1], stated?.[2]].map(
        (group) => Number((group ?? "").replaceAll(",", ""))
      );
      expect(statedAnalyzed).toBeGreaterThan(statedFound);

      await expect(
        claudeBar
          .locator("xpath=preceding-sibling::div[1]")
          .locator(WITHHELD_GLYPH)
      ).toHaveCount(1);

      await expect(claudeBar.locator(PAUSED_INDICATOR)).toHaveCount(1);
      await expect(claudeBar.locator(INDETERMINATE_HATCH)).toHaveCount(1);
    } finally {
      await launched.cleanup();
    }
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
    removeDirs([homes.claudeHome, homes.codexHome]);
  }
});

function createHarnessHomes(): {
  claudeHome: string;
  codexHome: string;
  env: Record<string, string>;
} {
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-onboarding-progress-claude-")
  );
  const codexHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-onboarding-progress-codex-")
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
  prefix: string,
  count: number
): { sessionId: string; slug: string; userText: string }[] {
  return Array.from({ length: count }, (_unused, index) => ({
    sessionId: `iss10624-${prefix}-${index}`,
    slug: `iss10624-${prefix}-${index}`,
    userText: `${prefix} ${index}: ${TRANSCRIPT_PADDING}`,
  }));
}

async function seedGuestProfileWithImportedCorpus(
  userDataDir: string,
  env: Record<string, string>,
  beforeLaunch?: (dir: string) => void
): Promise<void> {
  const first = await launchDesktopApp({
    beforeLaunch,
    env,
    keepFirstRunState: true,
    keepUserDataDir: true,
    userDataDir,
  });
  try {
    await gotoNav(first.page, "dashboard");
    await expect(async () => {
      const imported = await countHarnessSessionRows(
        userDataDir,
        SeedHarness.Claude
      );
      expect(imported).toBeGreaterThanOrEqual(IMPORTED_TRANSCRIPTS);
    }).toPass({ timeout: IMPORT_SETTLE_BUDGET_MS });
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
}
