import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { _electron, expect, type Page, test } from "@playwright/test";
import {
  dashboardOnboardedStorageKey,
  dashboardTourSeenStorageKey,
} from "../../src/renderer/components/dashboard/dashboard-storage-keys";
import { gotoNav, launchDesktopApp } from "./helpers/desktop-app";
import { launchElectronOrExplain } from "./helpers/electron-launch-attribution";
import { setImportPaused } from "./helpers/import-pause";
import { createReadinessFailureDiagnostic } from "./helpers/readiness-failure-diagnostic";
import {
  returningInstallSeedEnv,
  returningInstallSeedLaunchArgs,
} from "./helpers/returning-install-seed";
import { seedClaudeTranscripts } from "./helpers/seed";
import {
  readStartupBarFrames,
  recordStartupBarFrames,
} from "./helpers/startup-bar-frames";

const ANALYSIS_BAR_NAME =
  /^(Session analysis status|Desktop startup status|Agent history source files processed)$/;
const RETIRED_PROGRESS_SIGNALS = [
  { kind: "testid", value: "startup-readiness-panel" },
  { kind: "progressbar", value: "Desktop startup progress" },
  { kind: "progressbar", value: "Analysis progress" },
  { kind: "progressbar", value: "Dashboard progress" },
  { kind: "text", value: "Preparing dashboard…" },
  { kind: "text", value: "Analyzing locally" },
  { kind: "text", value: "Importing your agent history" },
  { kind: "progressbar", value: "Overall import progress" },
] as const;
const COUNTER_PAIR = /^\d{1,3}(?:,\d{3})* \/ \d{1,3}(?:,\d{3})*$/;
const STEP_BUDGET_MS = 30_000;
const INSET_MARGIN_TOP = /margin-top/;
const WHOLE_NUMBER = /^\d+$/;

test("ISS-10492: a signed-out guest gets exactly one progress surface, driven by startup readiness", async () => {
  test.setTimeout(240_000);

  const homes = createHarnessHomes();
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-guest-one-progress-")
  );
  seedClaudeTranscripts(
    homes.env.CLAUDE_HOME,
    Array.from({ length: 80 }, (_, index) => ({
      sessionId: `guest-progress-${index}`,
      slug: `guest-progress-${index}`,
      userText: `Seeded history source ${index}`,
    }))
  );
  const launched =
    await test.step("launch the real guest with first-frame Dashboard flags", () =>
      launchGuestWithDashboardStorage({
        env: homes.env,
        keepFirstRunState: true,
        userDataDir,
      }));

  try {
    await recordStartupBarFrames(launched.page);
    await test.step("navigate to the original guest dashboard", () =>
      gotoNav(launched.page, "dashboard"));
    const pauseDiagnostic = createReadinessFailureDiagnostic(
      test.info(),
      "guest-import-pause-last-report"
    );
    await test.step("pause the real import and await its parked acknowledgment", async () => {
      try {
        await setImportPaused(launched.page, true, {
          acknowledgeParked: true,
          observeReport: pauseDiagnostic.observe,
        });
      } catch (error) {
        await pauseDiagnostic.attach().catch(() => undefined);
        throw error;
      }
    });

    const bar = launched.page.getByRole("progressbar", {
      name: ANALYSIS_BAR_NAME,
    });
    await expect(bar).toBeVisible({ timeout: STEP_BUDGET_MS });

    await expect(launched.page.getByRole("progressbar")).toHaveCount(1);

    const label = await readBarLabel(launched.page);
    expect(label.length).toBeGreaterThan(0);

    await expect
      .poll(async () => (await readStartupBarFrames(launched.page)).length)
      .toBeGreaterThan(0);
    for (const frame of await readStartupBarFrames(launched.page)) {
      expect(frame.counter).toMatch(COUNTER_PAIR);
    }

    for (const signal of RETIRED_PROGRESS_SIGNALS) {
      await expect(locatorForSignal(launched.page, signal)).toHaveCount(0);
    }

    await expect(bar).toHaveAttribute("aria-valuenow", WHOLE_NUMBER);
    expect(Number(await bar.getAttribute("aria-valuenow"))).toBeLessThan(100);

    const shell = await readShellOffset(launched.page);
    expect(shell.barHeight).toBeGreaterThan(0);
    expect(shell.insetMarginTop).toBeCloseTo(shell.barHeight, 0);
    expect(shell.insetTop).toBeGreaterThanOrEqual(shell.barBottom - 0.5);

    await setImportPaused(launched.page, false, { acknowledgeParked: true });

    await expect(bar).toHaveCount(0, { timeout: 180_000 });
    await expect(launched.page.getByRole("progressbar")).toHaveCount(0);
    await expect(
      launched.page.locator('[data-slot="sidebar-inset"]')
    ).not.toHaveAttribute("style", INSET_MARGIN_TOP);
    expect(launched.pageErrors).toEqual([]);
  } finally {
    await launched.cleanup();
    fs.rmSync(userDataDir, { recursive: true, force: true });
    removeDirs(homes.dirs);
  }
});

function locatorForSignal(
  page: Page,
  signal: (typeof RETIRED_PROGRESS_SIGNALS)[number]
) {
  if (signal.kind === "testid") {
    return page.getByTestId(signal.value);
  }
  if (signal.kind === "progressbar") {
    return page.getByRole("progressbar", { name: signal.value });
  }
  return page.getByText(signal.value);
}

function readBarLabel(page: Page): Promise<string> {
  return page.evaluate(() => {
    const bar = document.querySelector('[role="status"].truncate');
    return bar?.textContent?.trim() ?? "";
  });
}

function createHarnessHomes(): {
  env: Record<string, string>;
  dirs: string[];
} {
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-guest-one-progress-claude-")
  );
  const codexHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-guest-one-progress-codex-")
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

function readShellOffset(page: Page): Promise<{
  barBottom: number;
  barHeight: number;
  insetMarginTop: number;
  insetTop: number;
}> {
  return page.evaluate(() => {
    let surface = document.querySelector('[role="progressbar"]');
    while (surface && getComputedStyle(surface).position !== "fixed") {
      surface = surface.parentElement;
    }
    const inset = document.querySelector('[data-slot="sidebar-inset"]');
    if (!(surface && inset)) {
      throw new Error("the bar surface or the shell inset is not mounted");
    }
    const bar = surface.getBoundingClientRect();
    return {
      barBottom: bar.bottom,
      barHeight: bar.height,
      insetMarginTop: Number.parseFloat(getComputedStyle(inset).marginTop),
      insetTop: inset.getBoundingClientRect().top,
    };
  });
}

function launchGuestWithDashboardStorage(
  options: Parameters<typeof launchDesktopApp>[0]
) {
  return launchDesktopApp({
    ...options,
    launchElectron: (launchOptions) =>
      launchElectronOrExplain(
        {
          ...launchOptions,
          args: [
            ...returningInstallSeedLaunchArgs(false),
            ...(launchOptions?.args ?? []),
          ],
          env: {
            ...launchOptions?.env,
            ...returningInstallSeedEnv(false, {
              [dashboardTourSeenStorageKey]: "1",
              [dashboardOnboardedStorageKey]: "1",
            }),
          },
        },
        (prepared) => _electron.launch(prepared)
      ),
  });
}
