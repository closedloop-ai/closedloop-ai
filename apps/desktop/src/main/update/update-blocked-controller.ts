import { PackagedUpdateInstallBlockedReason } from "../../shared/packaged-update-install-blocked-reason.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import type { DesktopUpdateDiagnostics } from "../telemetry/telemetry-protocol.js";
import type { PackagedUpdateState } from "./packaged-update-state.js";
import {
  formatUpdateBlockedBannerMessage,
  formatUpdateBlockedDialogBody,
  formatUpdateBlockedManualStepsBody,
  UPDATE_BLOCKED_DIALOG_TITLE,
  UPDATE_BLOCKED_LATER_BUTTON,
  UPDATE_BLOCKED_MOVE_BUTTON,
} from "./update-install-blocked.js";

export type UpdateBlockedTelemetry = {
  updateFailed: (input: DesktopUpdateDiagnostics) => void;
};

export type UpdateBlockedPlatform = {
  showMessageBox: (options: {
    type: "warning";
    title: string;
    message: string;
    detail: string;
    buttons: string[];
    defaultId: number;
    cancelId: number;
  }) => Promise<{ response: number }>;
  showErrorBox: (title: string, content: string) => void;
  moveToApplicationsFolder: () => boolean;
};

export type UpdateBlockedControllerDeps = {
  getPackagedUpdateState: () => PackagedUpdateState;
  setPackagedUpdateState: (patch: Partial<PackagedUpdateState>) => void;
  notifyPackagedUpdateStatus: () => void;
  telemetry: UpdateBlockedTelemetry;
  platform: UpdateBlockedPlatform;
  onDialogFlowSettled?: () => void;
};

export class UpdateBlockedController {
  private dialogShown = false;
  private readonly deps: UpdateBlockedControllerDeps;

  constructor(deps: UpdateBlockedControllerDeps) {
    this.deps = deps;
  }

  handleUpdateInstallBlocked(version?: string): void {
    gatewayLog.warn(
      "auto-update",
      `Update install blocked (read-only volume) version=${version ?? "unknown"}`
    );
    this.deps.setPackagedUpdateState({
      status: "error",
      available: true,
      downloaded: false,
      version,
      percent: undefined,
      error: formatUpdateBlockedBannerMessage(version),
      installBlockedReason: PackagedUpdateInstallBlockedReason.ReadOnlyVolume,
    });
    this.deps.notifyPackagedUpdateStatus();
    this.deps.telemetry.updateFailed({
      trigger: "install-blocked-read-only-volume",
      status: this.deps.getPackagedUpdateState().status,
      version,
      error: "app is translocated (read-only volume)",
      downloaded: false,
      readyToInstall: false,
    });
    this.showDialogOnce(version);
  }

  canMoveBlockedUpdateToApplications(): boolean {
    const state = this.deps.getPackagedUpdateState();
    return (
      state.status === "error" &&
      state.installBlockedReason ===
        PackagedUpdateInstallBlockedReason.ReadOnlyVolume
    );
  }

  attemptMoveToApplications(): boolean {
    try {
      return this.deps.platform.moveToApplicationsFolder();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      gatewayLog.warn(
        "auto-update",
        `moveToApplicationsFolder failed: ${message}`
      );
    }
    return false;
  }

  private showDialogOnce(version?: string): void {
    if (this.dialogShown) {
      return;
    }
    this.dialogShown = true;
    this.promptToMoveToApplications(version)
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        gatewayLog.warn(
          "auto-update",
          `update-blocked dialog failed: ${message}`
        );
      })
      .finally(() => {
        this.deps.onDialogFlowSettled?.();
      });
  }

  private async promptToMoveToApplications(version?: string): Promise<void> {
    const { response } = await this.deps.platform.showMessageBox({
      type: "warning",
      title: UPDATE_BLOCKED_DIALOG_TITLE,
      message: UPDATE_BLOCKED_DIALOG_TITLE,
      detail: formatUpdateBlockedDialogBody(version),
      buttons: [UPDATE_BLOCKED_MOVE_BUTTON, UPDATE_BLOCKED_LATER_BUTTON],
      defaultId: 0,
      cancelId: 1,
    });
    if (response !== 0) {
      gatewayLog.info(
        "auto-update",
        "user deferred moving the app to /Applications"
      );
      return;
    }
    const moved = this.attemptMoveToApplications();
    if (moved) {
      return;
    }
    this.showManualSteps(version);
  }

  private showManualSteps(
    version = this.deps.getPackagedUpdateState().version
  ): void {
    this.deps.platform.showErrorBox(
      UPDATE_BLOCKED_DIALOG_TITLE,
      formatUpdateBlockedManualStepsBody(version)
    );
  }
}
