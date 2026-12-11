import type { PackagedUpdateInstallBlockedReason } from "../../shared/packaged-update-install-blocked-reason.js";

export type PackagedUpdateStatus =
  | "idle"
  | "available"
  | "downloading"
  | "downloaded"
  | "not-available"
  | "error";

export type PackagedUpdateState = {
  status: PackagedUpdateStatus;
  available: boolean;
  downloaded: boolean;
  version?: string;
  percent?: number;
  error?: string;
  installBlockedReason?: PackagedUpdateInstallBlockedReason;
};

export type PackagedUpdateStatusPayload = {
  status: PackagedUpdateStatus;
  updateAvailable: boolean;
  readyToInstall: boolean;
  version?: string;
  percent?: number;
  error?: string;
  installBlockedReason?: PackagedUpdateInstallBlockedReason;
};

export const PACKAGED_UPDATE_NOT_DOWNLOADED_MESSAGE =
  "Update has not finished downloading yet";

const UPDATE_IN_FLIGHT_STATUSES: ReadonlySet<PackagedUpdateStatus> =
  new Set<PackagedUpdateStatus>(["available", "downloading", "downloaded"]);

export function isUpdateDownloadPhaseError(
  priorState: PackagedUpdateState,
  currentVersion: string,
  updaterDetail?: string
): boolean {
  if (isUpdateCheckPhaseError(updaterDetail)) {
    return false;
  }
  if (isUpdateInFlight(priorState)) {
    return true;
  }
  return (
    priorState.status === "error" &&
    priorState.version !== undefined &&
    priorState.version !== currentVersion
  );
}

export function createInitialPackagedUpdateState(): PackagedUpdateState {
  return {
    status: "idle",
    available: false,
    downloaded: false,
  };
}

export function mergePackagedUpdateState(
  current: PackagedUpdateState,
  patch: Partial<PackagedUpdateState>
): PackagedUpdateState {
  return {
    ...current,
    ...patch,
    installBlockedReason:
      "installBlockedReason" in patch ? patch.installBlockedReason : undefined,
  };
}

export function toPackagedUpdateStatusPayload(
  state: PackagedUpdateState
): PackagedUpdateStatusPayload {
  return {
    status: state.status,
    updateAvailable: state.available,
    readyToInstall: state.downloaded,
    ...(state.version !== undefined && { version: state.version }),
    ...(state.percent !== undefined && { percent: state.percent }),
    ...(state.error !== undefined && { error: state.error }),
    ...(state.installBlockedReason !== undefined && {
      installBlockedReason: state.installBlockedReason,
    }),
  };
}

export function assertPackagedUpdateReadyToInstall(
  state: PackagedUpdateState
): void {
  if (!state.downloaded) {
    throw new Error(PACKAGED_UPDATE_NOT_DOWNLOADED_MESSAGE);
  }
}

const UPDATE_CHECK_FAILURE_DETAIL_PREFIX = "Cannot check for updates";

export function isUpdateCheckPhaseError(updaterDetail?: string): boolean {
  return updaterDetail?.startsWith(UPDATE_CHECK_FAILURE_DETAIL_PREFIX) === true;
}

export function isCheckFailureOverInFlightUpdate(
  priorState: PackagedUpdateState,
  updaterDetail?: string
): boolean {
  return isUpdateCheckPhaseError(updaterDetail) && isUpdateInFlight(priorState);
}

export function isUpdateInFlight(state: PackagedUpdateState): boolean {
  return UPDATE_IN_FLIGHT_STATUSES.has(state.status);
}

export const PERSISTENT_BACKGROUND_CHECK_FAILURE_MS = 24 * 60 * 60 * 1000;

export function createBackgroundCheckFailureStreak() {
  let failingSince: number | null = null;
  let surfaced = false;
  let surfacedByBackground = false;
  return {
    fail(now: number): boolean {
      failingSince ??= now;
      if (
        surfaced ||
        now - failingSince < PERSISTENT_BACKGROUND_CHECK_FAILURE_MS
      ) {
        return false;
      }
      surfaced = true;
      surfacedByBackground = true;
      return true;
    },
    reported(): boolean {
      surfaced = true;
      return surfacedByBackground;
    },
    reset(): void {
      failingSince = null;
      surfaced = false;
      surfacedByBackground = false;
    },
  };
}

export type BackgroundCheckFailureStreak = ReturnType<
  typeof createBackgroundCheckFailureStreak
>;
