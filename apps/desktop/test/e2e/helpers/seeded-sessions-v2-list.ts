import {
  type ElectronApplication,
  expect,
  type Locator,
  type Page,
} from "@playwright/test";
import {
  clickDesktopDateRange,
  DesktopDateRangeLabel,
  gotoNavSettled,
  seedDesktopFeatureFlags,
} from "./desktop-app";
import type { SessionListSeed } from "./seed-branches-db";
import {
  type SeededSessionsDirs,
  withSeededSessionsProfile,
} from "./seeded-sessions-list";

const SESSIONS_NAV_ID = "sessions";

export const SCROLL_BAND_TEST_ID = "grid-table-scroll-band";

export const SEEDED_SESSIONS_V2_MOUNT_TIMEOUT_MS = 30_000;

export async function withSeededSessionsV2List(
  dirs: SeededSessionsDirs,
  options: {
    beforeRelaunch?: (userDataDir: string) => Promise<void>;
    dateRangePreset?: DesktopDateRangeLabel | null;
    env?: Record<string, string>;
    featureFlags: Record<string, boolean>;
    readyRowName: string;
    sessionsPageDataGate?: boolean;
    sessions: SessionListSeed[];
  },
  assertions: (
    page: Page,
    panel: Locator,
    app: ElectronApplication
  ) => Promise<void>
): Promise<void> {
  const dateRangePreset =
    options.dateRangePreset === undefined
      ? DesktopDateRangeLabel.AllTime
      : options.dateRangePreset;
  await withSeededSessionsProfile(
    dirs,
    {
      beforeRelaunch: async (userDataDir) => {
        seedDesktopFeatureFlags(userDataDir, options.featureFlags);
        await options.beforeRelaunch?.(userDataDir);
      },
      env: options.env,
      relaunch: { sessionsPageDataGate: options.sessionsPageDataGate },
      sessions: options.sessions,
    },
    async (page, app) => {
      const panel = await gotoNavSettled(page, SESSIONS_NAV_ID);
      if (dateRangePreset !== null) {
        await clickDesktopDateRange(page, dateRangePreset);
      }
      await expect(
        panel.getByRole("link", { exact: true, name: options.readyRowName })
      ).toBeVisible({ timeout: SEEDED_SESSIONS_V2_MOUNT_TIMEOUT_MS });
      await expectGridTableV2Mounted(panel);

      await assertions(page, panel, app);
    }
  );
}

export async function expectGridTableV2Mounted(panel: Locator): Promise<void> {
  await expect(panel.getByTestId(SCROLL_BAND_TEST_ID)).toBeVisible({
    timeout: SEEDED_SESSIONS_V2_MOUNT_TIMEOUT_MS,
  });
  await expect(panel.getByRole("grid").first()).toBeVisible();
}

export function columnHeaderById(panel: Locator, columnId: string): Locator {
  return panel.locator(`[role="columnheader"][data-column-id="${columnId}"]`);
}
