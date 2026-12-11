import {
  PACKAGED_UPDATE_INSTALL_BLOCKED_BANNER_MESSAGE,
  PackagedUpdateInstallBlockedReason,
  type PackagedUpdateInstallBlockedReason as PackagedUpdateInstallBlockedReasonValue,
} from "../../shared/packaged-update-install-blocked-reason";
import { isTransientUpdateNetworkError } from "../../shared/update-network-error";

export type UpdateBannerStatus =
  | "idle"
  | "available"
  | "downloading"
  | "downloaded"
  | "not-available"
  | "error";

export type UpdateBannerState = {
  status: UpdateBannerStatus;
  updateAvailable: boolean;
  readyToInstall: boolean;
  version?: string;
  percent?: number;
  error?: string;
  installBlockedReason?: PackagedUpdateInstallBlockedReasonValue;
};

export const UPDATE_INSTALL_BLOCKED_BANNER_MESSAGE =
  PACKAGED_UPDATE_INSTALL_BLOCKED_BANNER_MESSAGE;

export const INITIAL_UPDATE_BANNER_STATE: UpdateBannerState = {
  status: "idle",
  updateAvailable: false,
  readyToInstall: false,
};

const KNOWN_STATUSES: readonly UpdateBannerStatus[] = [
  "idle",
  "available",
  "downloading",
  "downloaded",
  "not-available",
  "error",
];

function asRecord(detail: unknown): Record<string, unknown> | null {
  return typeof detail === "object" && detail !== null
    ? (detail as Record<string, unknown>)
    : null;
}

function asStatus(value: unknown): UpdateBannerStatus | null {
  return typeof value === "string" &&
    (KNOWN_STATUSES as readonly string[]).includes(value)
    ? (value as UpdateBannerStatus)
    : null;
}

function asInstallBlockedReason(
  value: unknown
): PackagedUpdateInstallBlockedReasonValue | undefined {
  return value === PackagedUpdateInstallBlockedReason.ReadOnlyVolume
    ? value
    : undefined;
}

export function reduceUpdateStatusEvent(
  prev: UpdateBannerState,
  detail: unknown
): UpdateBannerState {
  const record = asRecord(detail);
  const status = record ? asStatus(record.status) : null;
  if (!(record && status)) {
    return prev;
  }
  return {
    status,
    updateAvailable: record.updateAvailable === true,
    readyToInstall: record.readyToInstall === true,
    version: typeof record.version === "string" ? record.version : undefined,
    percent: typeof record.percent === "number" ? record.percent : undefined,
    error: typeof record.error === "string" ? record.error : undefined,
    installBlockedReason: asInstallBlockedReason(record.installBlockedReason),
  };
}

export function reduceUpdateAvailableEvent(
  prev: UpdateBannerState,
  detail: unknown
): UpdateBannerState {
  const record = asRecord(detail);
  if (record?.updateAvailable !== true) {
    return prev;
  }
  const version =
    typeof record.version === "string" ? record.version : prev.version;
  if (isUpdateInstallBlocked(prev)) {
    return { ...prev, updateAvailable: true, version };
  }
  if (prev.status === "downloading" || prev.status === "downloaded") {
    return { ...prev, updateAvailable: true, version };
  }
  return {
    ...prev,
    status: "available",
    updateAvailable: true,
    readyToInstall: false,
    version,
  };
}

export function isUpdateBannerVisible(state: UpdateBannerState): boolean {
  if (state.status === "error") {
    return true;
  }
  if (state.status === "idle" || state.status === "not-available") {
    return false;
  }
  return state.updateAvailable || state.readyToInstall;
}

export function isUpdateInstallBlocked(state: UpdateBannerState): boolean {
  return (
    state.status === "error" &&
    state.installBlockedReason ===
      PackagedUpdateInstallBlockedReason.ReadOnlyVolume
  );
}

export function isUpdateApplyEnabled(state: UpdateBannerState): boolean {
  return (
    !isUpdateInstallBlocked(state) &&
    state.status === "downloaded" &&
    state.readyToInstall === true
  );
}

export function updateBannerMessage(state: UpdateBannerState): string {
  if (isUpdateInstallBlocked(state)) {
    return UPDATE_INSTALL_BLOCKED_BANNER_MESSAGE;
  }

  switch (state.status) {
    case "downloaded":
      return state.version
        ? `Version ${state.version} is ready to install.`
        : "A new version is ready to install.";
    case "downloading": {
      const pct =
        typeof state.percent === "number"
          ? ` (${Math.round(state.percent)}%)`
          : "";
      const ver = state.version ? ` ${state.version}` : "";
      return `Downloading update${ver}${pct}...`;
    }
    case "available":
      return state.version
        ? `Version ${state.version} is available and downloading.`
        : "A new version is available.";
    case "error":
      return state.error && !isTransientUpdateNetworkError(state.error)
        ? `Update error: ${state.error}`
        : "Update failed. It will retry automatically.";
    default:
      return "";
  }
}

export const UPDATE_BANNER_READY_TEST_ID = "update-banner-ready";
