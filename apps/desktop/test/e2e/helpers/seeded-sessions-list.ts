import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type ElectronApplication, expect, type Page } from "@playwright/test";
import { isolatedHarnessHomes } from "../../helpers/isolated-harness-homes";
import {
  clickDesktopDateRange,
  DesktopDateRangeLabel,
  gotoNav,
  type LaunchOptions,
  launchDesktopApp,
} from "./desktop-app";
import {
  type SessionListSeed,
  seedSessionsList,
  waitForBranchesSchema,
} from "./seed-branches-db";

export type SeededSessionsDirs = {
  claudeHome: string;
  codexHome: string;
  harnessHomesRoot: string;
  userDataDir: string;
};

export function makeSeededSessionsDirs(prefix: string): SeededSessionsDirs {
  return {
    claudeHome: fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-claude-`)),
    codexHome: fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-codex-`)),
    harnessHomesRoot: fs.mkdtempSync(
      path.join(os.tmpdir(), `${prefix}-homes-`)
    ),
    userDataDir: fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-udd-`)),
  };
}

export function seededSessionsEnv(
  dirs: SeededSessionsDirs,
  extra: Record<string, string> = {}
): Record<string, string> {
  return {
    ...isolatedHarnessHomes(dirs.harnessHomesRoot),
    CLAUDE_HOME: dirs.claudeHome,
    CODEX_HOME: dirs.codexHome,
    ...extra,
  };
}

export function cleanupSeededSessionsDirs(dirs: SeededSessionsDirs) {
  for (const dir of Object.values(dirs)) {
    fs.rmSync(dir, { force: true, recursive: true });
  }
}

export async function withSeededSessionsList(
  dirs: SeededSessionsDirs,
  sessions: SessionListSeed[],
  assertions: (
    page: Awaited<ReturnType<typeof launchDesktopApp>>["page"]
  ) => Promise<void>
) {
  await withSeededSessionsProfile(dirs, { sessions }, async (page) => {
    await gotoNav(page, "sessions");
    await clickDesktopDateRange(page, DesktopDateRangeLabel.AllTime);
    await expect(
      page.getByRole("link", { name: sessions[0].name as string })
    ).toBeVisible({ timeout: 30_000 });

    await assertions(page);
  });
}

export async function withSeededSessionsProfile(
  dirs: SeededSessionsDirs,
  options: {
    beforeRelaunch?: (userDataDir: string) => void | Promise<void>;
    env?: Record<string, string>;
    relaunch?: Pick<
      LaunchOptions,
      "sessionsPageDataGate" | "insightsReadFailureGate"
    >;
    sessions: SessionListSeed[];
  },
  onReady: (page: Page, app: ElectronApplication) => Promise<void>
): Promise<void> {
  const env = seededSessionsEnv(dirs, options.env);
  const first = await launchDesktopApp({
    env,
    keepUserDataDir: true,
    userDataDir: dirs.userDataDir,
  });
  try {
    await waitForBranchesSchema(dirs.userDataDir);
  } finally {
    await first.cleanup();
  }

  await seedSessionsList(dirs.userDataDir, options.sessions);
  await options.beforeRelaunch?.(dirs.userDataDir);

  const { app, page, pageErrors, cleanup } = await launchDesktopApp({
    ...options.relaunch,
    env,
    keepUserDataDir: true,
    userDataDir: dirs.userDataDir,
  });
  try {
    await onReady(page, app);
    expect(pageErrors).toEqual([]);
  } finally {
    await cleanup();
  }
}
