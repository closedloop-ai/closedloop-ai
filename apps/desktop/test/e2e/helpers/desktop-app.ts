import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ElectronApplication, Locator, Page } from "@playwright/test";
import { _electron as electron, expect } from "@playwright/test";
import { ONBOARDING_STATE_VERSION } from "@repo/api/src/types/onboarding-persistence.ts";
import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase.ts";
import { E2E_EPHEMERAL_LOOPBACK_PORTS_ARG } from "../../../src/main/lifecycle/loopback-port-isolation.js";
import { E2E_NO_REVEAL_ARG } from "../../../src/main/lifecycle/window-reveal-suppression.js";
import { DEV_UPDATE_CHECK_DISABLED_ENV } from "../../../src/main/update/dev-update-check-gate.js";
import { desktopGuestGuidedOnboardingStorageKey } from "../../../src/renderer/components/dashboard/dashboard-storage-keys";
import type { CloudReadReadinessSnapshot } from "../../../src/shared/cloud-read-readiness-contract.js";
import { E2E_FEATURE_FLAG_ASSIGNMENT_ARG } from "../../../src/shared/e2e-feature-flag-assignment-contract.js";
import {
  SYNC_LANE_IDS,
  SyncLaneDeadLetteredBasis,
  SyncLaneDrainState,
  SyncLaneId,
} from "../../../src/shared/sync-burndown-contract.js";
import {
  ambientHarnessHomes,
  isolatedHarnessHomes,
} from "../../helpers/isolated-harness-homes";
import {
  cloudSyncProgressEnv,
  type E2eCloudSyncProgress,
} from "./cloud-sync-progress-fixture";
import {
  E2E_DESKTOP_FEATURE_FLAG_SEED,
  E2E_DESKTOP_SETTINGS_SEED,
} from "./e2e-desktop-settings-seed";
import { mergeE2eFeatureFlagAssignment } from "./e2e-feature-flag-assignment-seed";
import {
  firstWindowOrExplainExit,
  harnessCloseTimeoutMs,
  launchElectronOrExplain,
} from "./electron-launch-attribution";
import {
  DESKTOP_MAIN_BUNDLE,
  E2E_REVEAL_WINDOW_OPT_IN_ARG,
} from "./electron-launch-preflight";
import {
  type PreloadGateOptions,
  preloadGateEnv,
  preloadGateLaunchArgs,
} from "./preload-gates";
import { captureProcessGroupId, killProcessGroup } from "./process-group-kill";
import {
  assertReturningInstallSeed,
  returningInstallSeedEnv,
  returningInstallSeedLaunchArgs,
} from "./returning-install-seed";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DESKTOP_ROOT = path.resolve(__dirname, "../../..");
export const MAIN_JS = DESKTOP_MAIN_BUNDLE;
const E2E_HELPERS_DIR = __dirname;
const APP_CLOSE_TIMEOUT_MS = 5000;
const APP_KILL_TIMEOUT_MS = 5000;
export const DESKTOP_SETTINGS_FILE = "desktop-settings.json";

export type LaunchOptions = PreloadGateOptions & {
  userDataPrefix?: string;
  userDataDir?: string;
  keepUserDataDir?: boolean;
  harnessHomesRoot?: string;
  env?: Record<string, string>;
  beforeLaunch?: (userDataDir: string) => void;
  keepFirstRunState?: boolean;
  cloudReadReadiness?: CloudReadReadinessSnapshot;
  computeTargetLinkBlock?: {
    refusedComputeTargetId: string | null;
    refusedBatchCount: number;
    firstRefusedAt: string;
  };
  cloudSyncProgress?: E2eCloudSyncProgress;
  revealWindow?: boolean;
  launchElectron?: ElectronLauncher;
};

export function windowRevealLaunchArgs(revealWindow: boolean): string[] {
  const watching = revealWindow || Boolean(process.env.PWDEBUG);
  return watching ? [E2E_REVEAL_WINDOW_OPT_IN_ARG] : [E2E_NO_REVEAL_ARG];
}

export function e2eAppLaunchArgs(revealWindow: boolean): string[] {
  return [
    ...windowRevealLaunchArgs(revealWindow),
    E2E_EPHEMERAL_LOOPBACK_PORTS_ARG,
    E2E_FEATURE_FLAG_ASSIGNMENT_ARG,
  ];
}

export type LaunchedApp = {
  app: ElectronApplication;
  page: Page;
  userDataDir: string;
  pageErrors: Error[];
  consoleErrors: string[];
  cleanup: () => Promise<void>;
};

export function cloudReadReadinessLaunchArgs(
  snapshot: CloudReadReadinessSnapshot | undefined
): string[] {
  return snapshot
    ? ["-r", path.join(E2E_HELPERS_DIR, "cloud-read-readiness-preload.cjs")]
    : [];
}

export function cloudReadReadinessEnv(
  snapshot: CloudReadReadinessSnapshot | undefined
): Record<string, string> {
  return snapshot
    ? { CL_E2E_CLOUD_READ_READINESS: JSON.stringify(snapshot) }
    : {};
}

export function computeTargetLinkBlockLaunchArgs(
  block: LaunchOptions["computeTargetLinkBlock"]
): string[] {
  return block
    ? [
        "-r",
        path.join(E2E_HELPERS_DIR, "compute-target-link-block-preload.cjs"),
      ]
    : [];
}

export function computeTargetLinkBlockEnv(
  block: LaunchOptions["computeTargetLinkBlock"]
): Record<string, string> {
  return block
    ? { CL_E2E_COMPUTE_TARGET_LINK_BLOCK: JSON.stringify(block) }
    : {};
}

type E2eLaneReadiness = CloudReadReadinessSnapshot["lanes"][number];

function readinessWithLanes(
  overrides: Partial<Record<SyncLaneId, Partial<E2eLaneReadiness>>> = {}
): CloudReadReadinessSnapshot {
  return {
    sampledAtIso: "2026-08-07T12:00:00.000Z",
    importComplete: true,
    lanes: SYNC_LANE_IDS.map((lane) => ({
      lane,
      state: SyncLaneDrainState.Drained,
      resumeBlocked: false,
      itemsRemaining: 0,
      itemsRemainingIsLowerBound: false,
      deadLetteredCount: 0,
      deadLetteredBasis: SyncLaneDeadLetteredBasis.QueueStatusCount,
      unmeasuredRows: 0,
      ...overrides[lane],
    })),
  };
}

export function drainedCloudReadReadiness(): CloudReadReadinessSnapshot {
  return readinessWithLanes();
}

export function outstandingCloudReadReadiness(
  itemsRemaining = 2985
): CloudReadReadinessSnapshot {
  return readinessWithLanes({
    [SyncLaneId.ComponentInventory]: {
      state: SyncLaneDrainState.Draining,
      itemsRemaining,
    },
    [SyncLaneId.InvocationParts]: {
      state: SyncLaneDrainState.DrainedWithDeadLetters,
      deadLetteredCount: 1,
    },
  });
}

export function stoppedLaneCloudReadReadiness(): CloudReadReadinessSnapshot {
  return readinessWithLanes({
    [SyncLaneId.TranscriptArchive]: {
      state: SyncLaneDrainState.NeverStarted,
    },
  });
}

export function mixedLaneCloudReadReadiness(): CloudReadReadinessSnapshot {
  return readinessWithLanes({
    [SyncLaneId.SessionMetadata]: {
      state: SyncLaneDrainState.Draining,
      itemsRemaining: 2900,
    },
    [SyncLaneId.TranscriptArchive]: {
      state: SyncLaneDrainState.Draining,
      itemsRemaining: 12,
    },
  });
}

export function resumeBlockedCloudReadReadiness(): CloudReadReadinessSnapshot {
  return readinessWithLanes({
    [SyncLaneId.SessionMetadata]: {
      resumeBlocked: true,
      state: SyncLaneDrainState.RemainingUnknown,
    },
  });
}

export function drainingCloudReadReadiness(
  itemsRemaining = 3401
): CloudReadReadinessSnapshot {
  return readinessWithLanes({
    [SyncLaneId.SessionMetadata]: {
      state: SyncLaneDrainState.Draining,
      itemsRemaining,
    },
  });
}

export async function launchDesktopApp(
  options: LaunchOptions = {}
): Promise<LaunchedApp> {
  const userDataDir =
    options.userDataDir ??
    fs.mkdtempSync(
      path.join(os.tmpdir(), options.userDataPrefix ?? "desktop-e2e-")
    );
  fs.mkdirSync(userDataDir, { recursive: true });
  const harnessHomesRoot =
    options.harnessHomesRoot ??
    fs.mkdtempSync(path.join(os.tmpdir(), "desktop-e2e-homes-"));

  const launched = await launchGuardedElectronApp({
    args: [
      ...returningInstallSeedLaunchArgs(options.keepFirstRunState),
      ...cloudReadReadinessLaunchArgs(options.cloudReadReadiness),
      ...computeTargetLinkBlockLaunchArgs(options.computeTargetLinkBlock),
      ...preloadGateLaunchArgs(options),
      MAIN_JS,
      `${USER_DATA_DIR_ARG}${userDataDir}`,
      ...e2eAppLaunchArgs(options.revealWindow === true),
    ],
    env: {
      ...process.env,
      ...cloudReadReadinessEnv(options.cloudReadReadiness),
      ...computeTargetLinkBlockEnv(options.computeTargetLinkBlock),
      ...cloudSyncProgressEnv(options.cloudSyncProgress),
      ...preloadGateEnv(options, userDataDir),
      CLOSEDLOOP_DISABLE_AUTO_UPDATE: "1",
      [DEV_UPDATE_CHECK_DISABLED_ENV]: "1",
      ELECTRON_DISABLE_SECURITY_WARNINGS: "1",
      OTEL_SDK_DISABLED: "1",
      CLOSEDLOOP_API_KEY: "",
      ...isolatedHarnessHomes(harnessHomesRoot),
      ...options.env,
      ...returningInstallSeedEnv(
        options.keepFirstRunState,
        RETURNING_INSTALL_LOCAL_STORAGE_SEED
      ),
    },
    launchElectron: options.launchElectron,
    beforeLaunch: () => {
      seedE2eDesktopSettings(userDataDir);
      options.beforeLaunch?.(userDataDir);
    },
    afterClose: () => {
      fs.rmSync(harnessHomesRoot, { recursive: true, force: true });
      if (!options.keepUserDataDir) {
        fs.rmSync(userDataDir, { recursive: true, force: true });
      }
    },
  });

  try {
    if (options.keepFirstRunState !== true) {
      await assertReturningInstallSeed(
        launched.page,
        RETURNING_INSTALL_LOCAL_STORAGE_SEED,
        SHELL_SETTLE_MS,
        launched.app
      );
    }
    return { ...launched, userDataDir };
  } catch (error) {
    await discardPartialLaunch(launched.cleanup);
    throw error;
  }
}

export async function gotoNav(page: Page, navId: string): Promise<void> {
  await gotoHash(page, `/${navId}`);
}

export function activeNavPanel(page: Page, navId: string): Locator {
  return page.locator(
    `[data-nav-panel="${navId}"][data-nav-panel-state="active"]`
  );
}

export async function gotoNavSettled(
  page: Page,
  navId: string,
  timeoutMs = 30_000
): Promise<Locator> {
  await gotoNav(page, navId);
  const panel = activeNavPanel(page, navId);
  await expect(panel).toBeVisible({ timeout: timeoutMs });
  return panel;
}

export async function gotoHash(page: Page, hashPath: string): Promise<void> {
  await page.evaluate((path) => {
    window.location.hash = path;
  }, hashPath);
}

const SHELL_SETTLE_MS = 60_000;

export const RETURNING_INSTALL_LOCAL_STORAGE_SEED: Readonly<
  Record<string, string>
> = {
  [desktopGuestGuidedOnboardingStorageKey]: JSON.stringify({
    revision: 1,
    state: {
      accountProvider: null,
      history: [OnboardingPhase.DashboardAvailable],
      organizationEstablished: true,
      phase: OnboardingPhase.Ready,
      resuming: false,
      version: ONBOARDING_STATE_VERSION,
    },
  }),
};

export async function closeElectronApp(
  app: ElectronApplication,
  child: ChildProcess | undefined,
  groupId: number | undefined
): Promise<void> {
  const closePromise = app.close();
  closePromise.catch(() => {});

  const closed = await resolvesWithin(
    closePromise,
    harnessCloseTimeoutMs(app, APP_CLOSE_TIMEOUT_MS)
  );
  if (!(closed && hasProcessExited(child))) {
    killProcessGroup(child, groupId);
  }
  await waitForProcessExit(child, APP_KILL_TIMEOUT_MS);
  if (!hasProcessExited(child)) {
    throw new Error(
      `[desktop-e2e] Electron process ${child?.pid ?? "unknown"} was still running ${APP_KILL_TIMEOUT_MS}ms after SIGKILL`
    );
  }
}

export function hasProcessExited(child: ChildProcess | undefined): boolean {
  return !child || child.exitCode !== null || child.signalCode !== null;
}

async function resolvesWithin(
  promise: Promise<unknown>,
  timeoutMs: number
): Promise<boolean> {
  let timeout: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise.then(
        () => true,
        () => false
      ),
      new Promise<boolean>((resolve) => {
        timeout = setTimeout(() => resolve(false), timeoutMs);
      }),
    ]);
  } finally {
    if (timeout) {
      clearTimeout(timeout);
    }
  }
}

async function waitForProcessExit(
  child: ChildProcess | undefined,
  timeoutMs: number
): Promise<void> {
  if (!child || hasProcessExited(child)) {
    return;
  }
  await new Promise<void>((resolve) => {
    const timeout = setTimeout(resolve, timeoutMs);
    child.once("exit", () => {
      clearTimeout(timeout);
      resolve();
    });
  });
}

function seedE2eDesktopSettings(userDataDir: string): void {
  mergeDesktopSettings(userDataDir, E2E_DESKTOP_SETTINGS_SEED);
  mergeE2eFeatureFlagAssignment(userDataDir, E2E_DESKTOP_FEATURE_FLAG_SEED);
}

function mergeDesktopSettings(
  userDataDir: string,
  patch: Record<string, unknown>
): void {
  const settingsPath = path.join(userDataDir, DESKTOP_SETTINGS_FILE);
  fs.writeFileSync(
    settingsPath,
    JSON.stringify({ ...readDesktopSettings(userDataDir), ...patch }, null, 2),
    "utf8"
  );
}

function readDesktopSettings(userDataDir: string): Record<string, unknown> {
  const settingsPath = path.join(userDataDir, DESKTOP_SETTINGS_FILE);
  return fs.existsSync(settingsPath)
    ? JSON.parse(fs.readFileSync(settingsPath, "utf8"))
    : {};
}

export function seedDesktopFeatureFlags(
  userDataDir: string,
  flags: Record<string, boolean>
): void {
  mergeDesktopSettings(userDataDir, flags);
  mergeE2eFeatureFlagAssignment(userDataDir, flags);
}

export function seedDesktopSyncSettings(
  userDataDir: string,
  settings: Record<string, unknown>
): void {
  mergeDesktopSettings(userDataDir, settings);
}

export function seedDesktopSettings(
  userDataDir: string,
  patch: Record<string, unknown>
): void {
  mergeDesktopSettings(userDataDir, patch);
}

export function seedDesktopSettingsDefaults(
  userDataDir: string,
  patch: Record<string, unknown>
): void {
  const existing = readDesktopSettings(userDataDir);
  const absent = Object.fromEntries(
    Object.entries(patch).filter(([key]) => !(key in existing))
  );
  if (Object.keys(absent).length > 0) {
    mergeDesktopSettings(userDataDir, absent);
  }
}

export function breadcrumbNav(page: Page): Locator {
  return page.getByRole("navigation", { name: "Breadcrumb" });
}

export function breadcrumbParentLink(page: Page, name: string): Locator {
  return breadcrumbNav(page).getByRole("link", { name });
}

export async function openDetailFromList(
  page: Page,
  rowLink: Locator,
  breadcrumbParentName: string
): Promise<void> {
  const targetRow = rowLink.first();
  await expect(targetRow).toBeVisible({ timeout: 30_000 });
  await targetRow.evaluate((element) => {
    const scroller = element.closest('[data-testid="grid-table-scroll-band"]');
    if (!(scroller instanceof HTMLElement)) {
      element.scrollIntoView({ block: "center", inline: "nearest" });
      return;
    }
    const elementRect = element.getBoundingClientRect();
    const scrollerRect = scroller.getBoundingClientRect();
    scroller.scrollTop +=
      elementRect.top -
      scrollerRect.top -
      scrollerRect.height / 2 +
      elementRect.height / 2;
  });
  try {
    await targetRow.click({ timeout: 5000 });
  } catch (error) {
    const href = await targetRow.getAttribute("href");
    if (!href?.startsWith("#/")) {
      throw error;
    }
    await targetRow.evaluate((element) => {
      if (!(element instanceof HTMLElement)) {
        throw new Error("list detail link is not an HTML element");
      }
      element.click();
    });
  }
  await expect(breadcrumbParentLink(page, breadcrumbParentName)).toBeVisible({
    timeout: 30_000,
  });
}

export async function waitForLocalAgentComponentList(
  page: Page,
  timeoutMs = 30_000
): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const listFn = (
            globalThis as unknown as {
              desktopApi?: {
                db?: {
                  listAgentComponents?: (
                    filters: unknown
                  ) => Promise<{ items?: unknown[] } | null>;
                };
              };
            }
          ).desktopApi?.db?.listAgentComponents;
          if (!listFn) {
            return false;
          }
          try {
            const result = await listFn({});
            return (result?.items?.length ?? 0) > 0;
          } catch {
            return false;
          }
        }),
      { timeout: timeoutMs }
    )
    .toBe(true);
}

export async function widenToAllTime(page: Page): Promise<void> {
  await selectDesktopDateRange(page, DesktopDateRangeLabel.AllTime);
}

export const USER_DATA_DIR_ARG = "--user-data-dir=";

export type ElectronLauncher = typeof electron.launch;

const defaultElectronLauncher: ElectronLauncher = (launchOptions = {}) =>
  launchElectronOrExplain(launchOptions, (prepared) =>
    electron.launch(prepared)
  );

export async function discardPartialLaunch(
  cleanup: () => Promise<void>
): Promise<void> {
  await cleanup().catch((teardownError: unknown) => {
    console.warn(
      "[desktop-e2e] partial-launch teardown failed; an Electron process or temp profile may have survived:",
      teardownError
    );
  });
}

export type GuardedLaunchOptions = Pick<
  NonNullable<Parameters<ElectronLauncher>[0]>,
  "args" | "env"
> & {
  launchElectron?: ElectronLauncher;
  beforeLaunch?: () => void;
  afterClose?: () => void;
};

export type GuardedLaunch = {
  app: ElectronApplication;
  page: Page;
  pageErrors: Error[];
  consoleErrors: string[];
  cleanup: () => Promise<void>;
};

export async function launchGuardedElectronApp(
  options: GuardedLaunchOptions
): Promise<GuardedLaunch> {
  let app: ElectronApplication | undefined;
  let child: ChildProcess | undefined;
  let groupId: number | undefined;
  const ambient = ambientHarnessHomes(options.env);
  const backstopRoot =
    ambient.length > 0
      ? fs.mkdtempSync(path.join(os.tmpdir(), "desktop-e2e-homes-backstop-"))
      : undefined;
  const backstopHomes =
    backstopRoot === undefined
      ? {}
      : Object.fromEntries(
          Object.entries(isolatedHarnessHomes(backstopRoot)).filter(([key]) =>
            ambient.includes(key)
          )
        );
  const cleanup = async (): Promise<void> => {
    try {
      if (app) {
        await closeElectronApp(app, child, groupId);
        if (!child) {
          throw new Error(
            "[desktop-e2e] no Electron child handle was captured at launch; exit could not be verified"
          );
        }
      }
    } finally {
      if (backstopRoot !== undefined) {
        fs.rmSync(backstopRoot, { recursive: true, force: true });
      }
      options.afterClose?.();
    }
  };

  try {
    options.beforeLaunch?.();
    app = await (options.launchElectron ?? defaultElectronLauncher)({
      args: options.args,
      env: { ...options.env, ...backstopHomes },
    });
    child = app.process();
    groupId = captureProcessGroupId(child);

    const page = await firstWindowOrExplainExit(app.firstWindow(), child);
    const pageErrors: Error[] = [];
    page.on("pageerror", (error) => {
      pageErrors.push(error);
    });
    const consoleErrors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") {
        consoleErrors.push(message.text());
      }
    });
    await page.waitForLoadState("domcontentloaded");

    return { app, page, pageErrors, consoleErrors, cleanup };
  } catch (error) {
    await discardPartialLaunch(cleanup);
    throw error;
  }
}

export const DesktopDateRangeLabel = {
  AllTime: "All time",
  Last7Days: "Last 7 days",
  Last30Days: "Last 30 days",
} as const;
export type DesktopDateRangeLabel =
  (typeof DesktopDateRangeLabel)[keyof typeof DesktopDateRangeLabel];

const DATE_RANGE_SETTLE_MS = 15_000;

export async function clickDesktopDateRange(
  page: Page,
  label: DesktopDateRangeLabel
): Promise<void> {
  await expect
    .poll(
      () =>
        page.locator(`[aria-label="${label}"]`).evaluateAll((elements) => {
          const onScreen = elements.find(
            (element) => element.getClientRects().length > 0
          );
          if (!(onScreen instanceof HTMLElement)) {
            return false;
          }
          onScreen.click();
          return true;
        }),
      { timeout: DATE_RANGE_SETTLE_MS }
    )
    .toBe(true);
}

export async function selectDesktopDateRange(
  page: Page,
  label: DesktopDateRangeLabel
): Promise<void> {
  const option = page.locator(`[aria-label="${label}"]:visible`).first();
  await expect(option).toBeVisible({ timeout: DATE_RANGE_SETTLE_MS });
  if ((await option.getAttribute("aria-checked")) === "true") {
    return;
  }
  await clickDesktopDateRange(page, label);
  await expect(
    page.locator(`[aria-label="${label}"]:visible`).first()
  ).toHaveAttribute("aria-checked", "true", {
    timeout: DATE_RANGE_SETTLE_MS,
  });
}

export const SETTINGS_SHELL_TEST_ID = "settings-shell";

export async function openSettingsPanel(
  page: Page,
  options: { panel?: string; intent?: string; timeoutMs?: number } = {}
): Promise<Locator> {
  const params = new URLSearchParams();
  if (options.panel !== undefined) {
    params.set("panel", options.panel);
  }
  if (options.intent !== undefined) {
    params.set("intent", options.intent);
  }
  const query = params.toString();
  await gotoHash(page, query.length === 0 ? "/settings" : `/settings?${query}`);
  const shell = page.getByTestId(SETTINGS_SHELL_TEST_ID);
  await expect(shell).toBeVisible({ timeout: options.timeoutMs ?? 30_000 });
  return shell;
}

/**
 * Select the Session detail's Details tab and return its panel once it shows.
 * `visible=true` scopes past the keep-alive-hidden views the renderer leaves
 * mounted. Call it after the detail has mounted.
 */
export async function openSessionDetails(page: Page): Promise<Locator> {
  await page
    .getByRole("tab", { exact: true, name: SESSION_DETAILS_TAB_NAME })
    .locator("visible=true")
    .click();
  const details = page
    .getByRole("tabpanel", { exact: true, name: SESSION_DETAILS_TAB_NAME })
    .locator("visible=true");
  await expect(details).toBeVisible({ timeout: 30_000 });
  return details;
}

const SESSION_DETAILS_TAB_NAME = "Details";
