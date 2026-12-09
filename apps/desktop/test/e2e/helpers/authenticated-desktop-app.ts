import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { InsightsSection } from "@closedloop-ai/loops-api/insights";
import type { ElectronApplication, Page } from "@playwright/test";
import type { DesktopSessionRecord } from "../../../src/main/session/desktop-session-store.js";
import { DEV_UPDATE_CHECK_DISABLED_ENV } from "../../../src/main/update/dev-update-check-gate.js";
import {
  DASHBOARD_FLAG_SET,
  dashboardOnboardedStorageKey,
  dashboardTourSeenStorageKey,
} from "../../../src/renderer/components/dashboard/dashboard-storage-keys";
import type { CloudReadReadinessSnapshot } from "../../../src/shared/cloud-read-readiness-contract.js";
import { isolatedHarnessHomes } from "../../helpers/isolated-harness-homes";
import {
  cloudSyncProgressEnv,
  type E2eCloudSyncProgress,
} from "./cloud-sync-progress-fixture";
import {
  cloudReadReadinessEnv,
  cloudReadReadinessLaunchArgs,
  discardPartialLaunch,
  type ElectronLauncher,
  e2eAppLaunchArgs,
  launchGuardedElectronApp,
  MAIN_JS,
  RETURNING_INSTALL_LOCAL_STORAGE_SEED,
  seedDesktopSettingsDefaults,
  USER_DATA_DIR_ARG,
} from "./desktop-app";
import { E2E_DESKTOP_SYNC_CONSENT_SEED } from "./e2e-desktop-settings-seed";
import {
  gatewayListenGateEnv,
  gatewayListenGateLaunchArgs,
} from "./gateway-listen-gate";
import {
  insightsSectionHoldGateEnv,
  insightsSectionHoldGateLaunchArgs,
} from "./insights-section-hold-gate";
import {
  assertReturningInstallSeed,
  returningInstallSeedEnv,
  returningInstallSeedLaunchArgs,
} from "./returning-install-seed";
import { prepareSameProcessAuthSeed } from "./same-process-auth-seed";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export type AuthenticatedDesktopApp = {
  app: ElectronApplication;
  cleanup: () => Promise<void>;
  page: Page;
  pageErrors: Error[];
};

export type AuthenticatedDesktopLaunchOptions = {
  beforeLaunch?: (userDataDir: string) => void;
  env?: Record<string, string>;
  userDataDir: string;
  returningInstall?: boolean;
  seedDashboardStorage?: boolean;
  sameProcessSessionSeed?: DesktopSessionRecord;
  appArgs?: readonly string[];
  harnessHomesRoot?: string;
  cloudReadReadiness?: CloudReadReadinessSnapshot;
  cloudSyncProgress?: E2eCloudSyncProgress;
  insightsSectionHold?: InsightsSection;
  launchElectron?: ElectronLauncher;
};

export async function launchAuthenticatedDesktopApp({
  appArgs = [],
  beforeLaunch,
  cloudReadReadiness,
  env,
  userDataDir,
  harnessHomesRoot: requestedHarnessHomesRoot,
  cloudSyncProgress,
  insightsSectionHold,
  launchElectron,
  returningInstall = false,
  seedDashboardStorage = false,
  sameProcessSessionSeed,
}: AuthenticatedDesktopLaunchOptions): Promise<AuthenticatedDesktopApp> {
  if (returningInstall && seedDashboardStorage) {
    throw new Error("Choose one authenticated first-frame storage seed");
  }
  const keepFirstRunState = !(returningInstall || seedDashboardStorage);
  const storageSeed = seedDashboardStorage
    ? dashboardCompletedStorageSeed
    : returningDashboardSeed;
  fs.mkdirSync(userDataDir, { recursive: true });
  const harnessHomesRoot =
    requestedHarnessHomesRoot ??
    fs.mkdtempSync(path.join(os.tmpdir(), "desktop-e2e-auth-homes-"));
  const authSeedPreload =
    sameProcessSessionSeed === undefined
      ? undefined
      : path.join(harnessHomesRoot, "same-process-auth-seed.cjs");
  const linuxSafeStorageArgs =
    process.platform === "linux"
      ? [
          "-r",
          path.join(__dirname, "linux-safe-storage-preload.cjs"),
          "--password-store=basic",
        ]
      : [];

  const { app, page, pageErrors, cleanup } = await launchGuardedElectronApp({
    args: [
      ...returningInstallSeedLaunchArgs(keepFirstRunState),
      ...linuxSafeStorageArgs,
      ...(authSeedPreload === undefined ? [] : ["-r", authSeedPreload]),
      ...gatewayListenGateLaunchArgs(),
      ...cloudReadReadinessLaunchArgs(cloudReadReadiness),
      ...insightsSectionHoldGateLaunchArgs(insightsSectionHold),
      MAIN_JS,
      `${USER_DATA_DIR_ARG}${userDataDir}`,
      ...e2eAppLaunchArgs(false),
      ...appArgs,
    ],
    env: {
      ...process.env,
      ...cloudReadReadinessEnv(cloudReadReadiness),
      ...cloudSyncProgressEnv(cloudSyncProgress),
      ...gatewayListenGateEnv(false, userDataDir),
      ...insightsSectionHoldGateEnv(insightsSectionHold),
      CLOSEDLOOP_DISABLE_AUTO_UPDATE: "1",
      [DEV_UPDATE_CHECK_DISABLED_ENV]: "1",
      ELECTRON_DISABLE_SECURITY_WARNINGS: "1",
      OTEL_SDK_DISABLED: "1",
      ...isolatedHarnessHomes(harnessHomesRoot),
      ...env,
      ...returningInstallSeedEnv(keepFirstRunState, storageSeed),
    },
    launchElectron,
    beforeLaunch: () => {
      seedDesktopSettingsDefaults(userDataDir, E2E_DESKTOP_SYNC_CONSENT_SEED);
      beforeLaunch?.(userDataDir);
      if (sameProcessSessionSeed !== undefined) {
        prepareSameProcessAuthSeed(
          harnessHomesRoot,
          userDataDir,
          sameProcessSessionSeed
        );
      }
    },
    afterClose: () => {
      fs.rmSync(harnessHomesRoot, { recursive: true, force: true });
    },
  });

  try {
    if (!keepFirstRunState) {
      await assertReturningInstallSeed(page, storageSeed, 60_000, app);
    }
    return { app, page, pageErrors, cleanup };
  } catch (error) {
    await discardPartialLaunch(cleanup);
    throw error;
  }
}

const returningDashboardSeed: Readonly<Record<string, string>> = {
  ...RETURNING_INSTALL_LOCAL_STORAGE_SEED,
  [dashboardOnboardedStorageKey]: DASHBOARD_FLAG_SET,
};

const dashboardCompletedStorageSeed: Readonly<Record<string, string>> = {
  [dashboardOnboardedStorageKey]: DASHBOARD_FLAG_SET,
  [dashboardTourSeenStorageKey]: DASHBOARD_FLAG_SET,
};
