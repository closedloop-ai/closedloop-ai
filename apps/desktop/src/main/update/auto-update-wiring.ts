import {
  buildDesktopUpdaterRequestHeaders,
  narrowDesktopUpdaterHeadersForRedirect,
} from "@repo/api/src/types/desktop-client-attribution";
import { app } from "electron";
import pkg from "electron-updater";
import {
  isNetworkError,
  isTransientUpdateNetworkError,
} from "../../shared/update-network-error.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import { electronLog } from "../logging/persistent-log.js";
import { Observability } from "../telemetry/observability.js";
import { isDevUpdateCheckDisabled } from "./dev-update-check-gate.js";
import {
  configureFakeUpdateFeed,
  getFakeUpdateFeedUrl,
  isFakeUpdateFeedActive,
  isPackagedUpdateFlowActive,
} from "./fake-update-feed.js";
import {
  type BackgroundCheckFailureStreak,
  createBackgroundCheckFailureStreak,
  isCheckFailureOverInFlightUpdate,
  isUpdateCheckPhaseError,
  isUpdateDownloadPhaseError,
  isUpdateInFlight,
  type PackagedUpdateState,
} from "./packaged-update-state.js";
import {
  isAppTranslocated,
  isReadOnlyVolumeUpdateError,
} from "./update-install-blocked.js";
import type { DesktopUpdateLifecycleReporter } from "./update-lifecycle-telemetry.js";

const { autoUpdater } = pkg;

const UPDATE_CHECK_INTERVAL_MS = 5 * 60 * 1000;

let foregroundChecksInFlight = 0;

export type DesktopUpdateWiringDeps = {
  getPackagedUpdateState: () => PackagedUpdateState;
  setPackagedUpdateState: (patch: Partial<PackagedUpdateState>) => void;
  notifyPackagedUpdateStatus: () => void;
  handleUpdateInstallBlocked: (version?: string) => void;
  guardUpdateDownload: (
    result: Awaited<ReturnType<typeof autoUpdater.checkForUpdates>>
  ) => void;
  sendUpdateAvailableToRenderer: (payload: {
    updateAvailable: boolean;
    version: string;
    readyToInstall: boolean;
  }) => void;
  checkForUpdate: () => Promise<{ updateAvailable: boolean }>;
  notifyRendererDevUpdateReady: () => void;
  getUpdateCheckTimer: () => NodeJS.Timeout | null;
  setUpdateCheckTimer: (timer: NodeJS.Timeout) => void;
  getComputeTargetId: () => string | null;
  updateTelemetry: DesktopUpdateLifecycleReporter;
};

type PackagedUpdateFeedState = {
  updateInstallBlocked: boolean;
  fakeFeedActive: boolean;
};

export function installDesktopUpdateLane(
  deps: DesktopUpdateWiringDeps
): DesktopUpdateLane {
  if (isPackagedUpdateFlowActive(app.isPackaged)) {
    registerPackagedUpdaterEvents(deps, configurePackagedUpdateFeed());
    return {
      startChecks: () => {
        checkForPackagedUpdatesNow(deps);
        schedulePackagedUpdatePolling(deps);
      },
      checkNow: (onUpToDate) => checkForPackagedUpdatesNow(deps, onUpToDate),
    };
  }
  if (isDevUpdateCheckDisabled()) {
    return { startChecks: () => undefined, checkNow: () => undefined };
  }
  return {
    startChecks: () => {
      checkForDevUpdateNow(deps);
      scheduleDevUpdatePolling(deps);
    },
    checkNow: () => checkForDevUpdateNow(deps),
  };
}

function configurePackagedUpdateFeed(): PackagedUpdateFeedState {
  autoUpdater.logger = electronLog;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  const updateInstallBlocked = isAppTranslocated(
    process.platform,
    process.execPath
  );
  if (updateInstallBlocked) {
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    gatewayLog.warn(
      "auto-update",
      "App is translocated (read-only volume); update install disabled until the app is moved to /Applications"
    );
  }
  const fakeFeedUrl = getFakeUpdateFeedUrl();
  const fakeFeedActive = isFakeUpdateFeedActive(app.isPackaged);
  if (fakeFeedActive && fakeFeedUrl !== null) {
    configureFakeUpdateFeed(autoUpdater, fakeFeedUrl);
    autoUpdater.autoDownload = false;
    gatewayLog.info(
      "auto-update",
      `Fake update feed active url=${fakeFeedUrl} (e2e seam)`
    );
  }
  return { updateInstallBlocked, fakeFeedActive };
}

function registerPackagedUpdaterErrorHandler(
  deps: DesktopUpdateWiringDeps,
  backgroundFailures: BackgroundCheckFailureStreak
): void {
  autoUpdater.on("error", (err, updaterDetail) => {
    const heldBack = holdBackBackgroundCheckFailure(
      deps,
      backgroundFailures,
      err.message,
      updaterDetail
    );
    const level = heldBack || isNetworkError(err.message) ? "debug" : "error";
    gatewayLog[level]("auto-update", `Auto-update error: ${err.message}`);
    if (
      heldBack ||
      isCheckFailureOverInFlightUpdate(
        deps.getPackagedUpdateState(),
        updaterDetail
      )
    ) {
      deps.updateTelemetry.checkFailed(err.message);
      return;
    }
    if (isReadOnlyVolumeUpdateError(err.message)) {
      autoUpdater.autoDownload = false;
      autoUpdater.autoInstallOnAppQuit = false;
      deps.updateTelemetry.installBlocked(
        deps.getPackagedUpdateState().version
      );
      deps.handleUpdateInstallBlocked(deps.getPackagedUpdateState().version);
      return;
    }
    let alreadyReported = false;
    if (
      isUpdateCheckPhaseError(updaterDetail) &&
      foregroundChecksInFlight > 0
    ) {
      alreadyReported = backgroundFailures.reported();
    }
    const priorState = deps.getPackagedUpdateState();
    deps.setPackagedUpdateState({
      status: "error",
      available: false,
      downloaded: false,
      error: err.message,
      percent: undefined,
    });
    deps.notifyPackagedUpdateStatus();
    reportUpdaterError(deps, priorState, err.message, updaterDetail);
    if (alreadyReported) {
      return;
    }
    const state = deps.getPackagedUpdateState();
    Observability.electronUpdateFailed({
      trigger: "updater-error",
      status: state.status,
      version: state.version,
      error: err.message,
      downloaded: state.downloaded,
      readyToInstall: state.downloaded,
    });
  });
}

function reportUpdaterError(
  deps: DesktopUpdateWiringDeps,
  priorState: PackagedUpdateState,
  message: string,
  updaterDetail: string | undefined
): void {
  if (isUpdateDownloadPhaseError(priorState, app.getVersion(), updaterDetail)) {
    deps.updateTelemetry.downloadFailed(priorState.version, message);
    return;
  }
  deps.updateTelemetry.checkFailed(message);
}

function registerPackagedUpdaterEvents(
  deps: DesktopUpdateWiringDeps,
  feedState: PackagedUpdateFeedState
): void {
  const backgroundFailures = createBackgroundCheckFailureStreak();
  registerPackagedUpdaterErrorHandler(deps, backgroundFailures);
  registerUpdaterDownloadHeaderNarrowing();
  autoUpdater.on("update-available", (info) => {
    deps.updateTelemetry.checked(info.version);
    deps.updateTelemetry.available(info.version);
    if (feedState.updateInstallBlocked && !feedState.fakeFeedActive) {
      deps.updateTelemetry.installBlocked(info.version);
      deps.handleUpdateInstallBlocked(info.version);
      return;
    }
    deps.setPackagedUpdateState({
      status: "available",
      available: true,
      downloaded: false,
      version: info.version,
      error: undefined,
      percent: undefined,
    });
    gatewayLog.info(
      "auto-update",
      `Update available version=${info.version}; waiting for download`
    );
    deps.notifyPackagedUpdateStatus();
    deps.sendUpdateAvailableToRenderer({
      updateAvailable: true,
      version: info.version,
      readyToInstall: false,
    });
    if (autoUpdater.autoDownload) {
      deps.updateTelemetry.downloadStarted(info.version);
    }
    if (feedState.fakeFeedActive) {
      deps.setPackagedUpdateState({
        status: "downloaded",
        available: true,
        downloaded: true,
        version: info.version,
        percent: 100,
        error: undefined,
      });
      gatewayLog.info(
        "auto-update",
        `fake-feed: marked downloaded version=${info.version}`
      );
      deps.notifyPackagedUpdateStatus();
    }
  });
  autoUpdater.on("download-progress", (progress) => {
    const percent =
      typeof progress.percent === "number"
        ? Math.max(0, Math.min(100, progress.percent))
        : undefined;
    deps.setPackagedUpdateState({
      status: "downloading",
      available: true,
      downloaded: false,
      percent,
      error: undefined,
    });
    gatewayLog.debug(
      "auto-update",
      () =>
        `Update download progress version=${deps.getPackagedUpdateState().version ?? "unknown"} percent=${percent?.toFixed(1) ?? "unknown"}`
    );
    deps.notifyPackagedUpdateStatus();
  });
  autoUpdater.on("update-downloaded", (info) => {
    deps.updateTelemetry.downloadSucceeded(info.version);
    deps.setPackagedUpdateState({
      status: "downloaded",
      available: true,
      downloaded: true,
      version: info.version,
      percent: 100,
      error: undefined,
    });
    gatewayLog.info(
      "auto-update",
      `Update downloaded version=${info.version}; ready to restart`
    );
    deps.notifyPackagedUpdateStatus();
  });
  autoUpdater.on("update-not-available", (info) => {
    deps.updateTelemetry.checked();
    deps.setPackagedUpdateState({
      status: "not-available",
      available: false,
      downloaded: false,
      version: info.version,
      percent: undefined,
      error: undefined,
    });
    gatewayLog.debug(
      "auto-update",
      () => `No packaged update available version=${info.version ?? "unknown"}`
    );
    deps.notifyPackagedUpdateStatus();
  });
  autoUpdater.on("update-available", backgroundFailures.reset);
  autoUpdater.on("update-not-available", backgroundFailures.reset);
}

function checkForPackagedUpdatesNow(
  deps: DesktopUpdateWiringDeps,
  onUpToDate?: () => Promise<unknown>
): void {
  checkForStampedUpdates(deps.getComputeTargetId)
    .then((result) => {
      deps.guardUpdateDownload(result);
      if (onUpToDate && result?.isUpdateAvailable === false) {
        Promise.resolve()
          .then(onUpToDate)
          .catch((err: unknown) => {
            const msg = err instanceof Error ? err.message : String(err);
            gatewayLog.error("auto-update", `Up-to-date notice failed: ${msg}`);
          });
      }
    })
    .catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      gatewayLog.error("auto-update", `Failed to check for updates: ${msg}`);
      if (isUpdateInFlight(deps.getPackagedUpdateState())) {
        return;
      }
      deps.setPackagedUpdateState({
        status: "error",
        available: false,
        downloaded: false,
        error: msg,
        percent: undefined,
      });
      deps.notifyPackagedUpdateStatus();
    });
}

function schedulePackagedUpdatePolling(deps: DesktopUpdateWiringDeps): void {
  clearExistingUpdateCheckTimer(deps);
  deps.setUpdateCheckTimer(
    setInterval(() => {
      checkForStampedUpdates(deps.getComputeTargetId, { background: true })
        .then((result) => deps.guardUpdateDownload(result))
        .catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          gatewayLog.debug(
            "auto-update",
            `Failed to check for updates: ${msg}`
          );
        });
    }, UPDATE_CHECK_INTERVAL_MS)
  );
}

function checkForDevUpdateNow(deps: DesktopUpdateWiringDeps): void {
  deps
    .checkForUpdate()
    .then((result) => {
      if (result.updateAvailable) {
        deps.notifyRendererDevUpdateReady();
      }
    })
    .catch(() => {});
}

function scheduleDevUpdatePolling(deps: DesktopUpdateWiringDeps): void {
  clearExistingUpdateCheckTimer(deps);
  deps.setUpdateCheckTimer(
    setInterval(() => {
      deps
        .checkForUpdate()
        .then((result) => {
          if (result.updateAvailable) {
            deps.notifyRendererDevUpdateReady();
          }
        })
        .catch(() => {});
    }, UPDATE_CHECK_INTERVAL_MS)
  );
}

function clearExistingUpdateCheckTimer(deps: DesktopUpdateWiringDeps): void {
  const existing = deps.getUpdateCheckTimer();
  if (existing) {
    clearInterval(existing);
  }
}

export function checkForStampedUpdates(
  getComputeTargetId: () => string | null,
  { background = false }: { background?: boolean } = {}
): ReturnType<typeof autoUpdater.checkForUpdates> {
  registerUpdaterDownloadHeaderNarrowing();
  autoUpdater.requestHeaders = buildDesktopUpdaterRequestHeaders({
    computeTargetId: resolveComputeTargetIdForUpdater(getComputeTargetId),
    clientVersion: app.getVersion(),
  });
  if (background) {
    return autoUpdater.checkForUpdates();
  }
  foregroundChecksInFlight += 1;
  return autoUpdater.checkForUpdates().finally(() => {
    foregroundChecksInFlight -= 1;
  });
}

function resolveComputeTargetIdForUpdater(
  getComputeTargetId: () => string | null
): string | null {
  try {
    return getComputeTargetId();
  } catch {
    return null;
  }
}

function registerUpdaterDownloadHeaderNarrowing(): void {
  if (
    autoUpdater
      .listeners("update-available")
      .includes(narrowUpdaterHeadersForDownload)
  ) {
    return;
  }
  autoUpdater.on("update-available", narrowUpdaterHeadersForDownload);
}

function narrowUpdaterHeadersForDownload(): void {
  autoUpdater.requestHeaders = narrowDesktopUpdaterHeadersForRedirect(
    autoUpdater.requestHeaders
  );
}

function holdBackBackgroundCheckFailure(
  deps: DesktopUpdateWiringDeps,
  backgroundFailures: BackgroundCheckFailureStreak,
  message: string,
  updaterDetail: string | undefined
): boolean {
  return (
    isUpdateCheckPhaseError(updaterDetail) &&
    foregroundChecksInFlight === 0 &&
    isTransientUpdateNetworkError(message) &&
    !isUpdateInFlight(deps.getPackagedUpdateState()) &&
    !isReadOnlyVolumeUpdateError(message) &&
    !backgroundFailures.fail(Date.now())
  );
}

type DesktopUpdateLane = {
  startChecks: () => void;
  checkNow: (onUpToDate: () => Promise<unknown>) => void;
};
