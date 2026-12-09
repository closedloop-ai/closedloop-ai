import { app } from "electron";
import type pkg from "electron-updater";
import { UpdateIpcChannel } from "../../shared/update-ipc-channel.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import { Observability } from "../telemetry/observability.js";
import { isPackagedUpdateFlowActive } from "../update/fake-update-feed.js";
import {
  assertPackagedUpdateReadyToInstall,
  isUpdateInFlight,
  PACKAGED_UPDATE_NOT_DOWNLOADED_MESSAGE,
  type PackagedUpdateState,
  type PackagedUpdateStatusPayload,
} from "../update/packaged-update-state.js";
import type { DesktopUpdateLifecycleReporter } from "../update/update-lifecycle-telemetry.js";
import { assertTrustedIpcSender } from "./ipc-trusted-sender.js";

type UnpackagedUpdateCheckResult = {
  updateAvailable: boolean;
  currentHash: string;
  remoteHash: string;
};

type IpcMainLike = {
  handle: (
    channel: UpdateIpcChannel,
    listener: (event: unknown, ...args: unknown[]) => unknown
  ) => void;
};

type UpdateIpcDeps = {
  isTrustedSender: (sender: unknown) => boolean;
  getPackagedUpdateState: () => PackagedUpdateState;
  setPackagedUpdateState: (patch: Partial<PackagedUpdateState>) => void;
  getPackagedUpdateStatusPayload: () => PackagedUpdateStatusPayload;
  checkForUpdates: () => ReturnType<typeof pkg.autoUpdater.checkForUpdates>;
  guardUpdateDownload: (
    result: Awaited<ReturnType<typeof pkg.autoUpdater.checkForUpdates>>
  ) => void;
  checkForUpdate: () => Promise<UnpackagedUpdateCheckResult>;
  notifyPackagedUpdateStatus: () => void;
  setApplyingDownloadedUpdate: (value: boolean) => void;
  applyUpdate: () => Promise<void>;
  updateTelemetry: DesktopUpdateLifecycleReporter;
};

async function runPackagedUpdateCheck(
  deps: UpdateIpcDeps
): Promise<PackagedUpdateStatusPayload> {
  deps.guardUpdateDownload(await deps.checkForUpdates());
  return deps.getPackagedUpdateStatusPayload();
}

function handleUpdateCheckError(
  deps: UpdateIpcDeps,
  error: unknown
): PackagedUpdateStatusPayload | { updateAvailable: false; error: string } {
  const message = error instanceof Error ? error.message : "unknown error";
  if (app.isPackaged) {
    if (isUpdateInFlight(deps.getPackagedUpdateState())) {
      return deps.getPackagedUpdateStatusPayload();
    }
    deps.setPackagedUpdateState({
      status: "error",
      available: false,
      downloaded: false,
      error: message,
    });
    deps.notifyPackagedUpdateStatus();
    return deps.getPackagedUpdateStatusPayload();
  }
  return {
    updateAvailable: false,
    error: message,
  };
}

function applyPackagedUpdate(deps: UpdateIpcDeps): void {
  const state = deps.getPackagedUpdateState();
  gatewayLog.info(
    "auto-update",
    `apply-update IPC invoked status=${state.status} downloaded=${state.downloaded}`
  );
  try {
    assertPackagedUpdateReadyToInstall(state);
  } catch {
    const message = PACKAGED_UPDATE_NOT_DOWNLOADED_MESSAGE;
    gatewayLog.warn("auto-update", message);
    Observability.electronUpdateFailed({
      trigger: "apply-before-downloaded",
      status: state.status,
      version: state.version,
      error: message,
      downloaded: state.downloaded,
      readyToInstall: false,
    });
    throw new Error(message);
  }

  deps.setApplyingDownloadedUpdate(true);
  deps.updateTelemetry.installStarted(state.version);
  Observability.electronUpdateInitiated({
    trigger: "renderer-apply-update",
    status: state.status,
    version: state.version,
    downloaded: true,
    readyToInstall: true,
  });
  gatewayLog.info(
    "auto-update",
    "apply-update: requesting graceful quit before updater install"
  );
  app.quit();
}

export function registerUpdateIpcHandlers(
  ipcMainLike: IpcMainLike,
  deps: UpdateIpcDeps
): void {
  ipcMainLike.handle(UpdateIpcChannel.CheckForUpdate, async (event) => {
    assertTrustedIpcSender(deps.isTrustedSender, event);
    try {
      if (isPackagedUpdateFlowActive(app.isPackaged)) {
        return await runPackagedUpdateCheck(deps);
      }
      return await deps.checkForUpdate();
    } catch (error) {
      return handleUpdateCheckError(deps, error);
    }
  });
  ipcMainLike.handle(UpdateIpcChannel.ApplyUpdate, async (event) => {
    assertTrustedIpcSender(deps.isTrustedSender, event);
    if (isPackagedUpdateFlowActive(app.isPackaged)) {
      applyPackagedUpdate(deps);
      return;
    }
    await deps.applyUpdate();
  });
}
