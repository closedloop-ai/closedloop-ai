import { BinaryPathsIpcChannel } from "../../shared/binary-paths-ipc-channel.js";
import type { DesktopSettings } from "../../shared/contracts.js";
import {
  DESKTOP_TRANSCRIPT_SYNC_FEATURE_FLAG_KEY,
  type FlagKey,
} from "../../shared/feature-flags.js";
import {
  normalizeScopePath,
  validateSandboxBaseDirectory,
} from "../../shared/sandbox-policy.js";
import { SettingsIpcChannel } from "../../shared/settings-ipc-channel.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import type { ApiKeyStore } from "../settings/api-key-store.js";
import {
  normalizeAndValidateOrigin,
  normalizeWebAppOrigin,
} from "../settings/origin-policy.js";
import type { SettingsStore } from "../settings/settings-store.js";
import { assertTrustedIpcSender } from "./ipc-trusted-sender.js";

type UpdateSettingsPayload = Partial<Record<FlagKey, boolean>> & {
  sandboxBaseDirectory?: string;
  onboardingCompleted?: boolean;
  apiOrigin?: string;
  webAppOrigin?: string;
  verboseLogging?: boolean;
};

type IpcMainLike = {
  handle: (
    channel: SettingsIpcChannel,
    listener: (event: unknown, ...args: unknown[]) => unknown
  ) => void;
};

type SettingsIpcDeps = {
  isTrustedSender: (sender: unknown) => boolean;
  settingsStore: SettingsStore;
  apiKeyStore: ApiKeyStore;
  isGoldenMode: () => boolean;
  cancelManagedOnboardingForUserChange: (reason: string) => void;
  getCloudConnectionEnabled: () => boolean;
  setCloudConnectionEnabled: (enabled: boolean) => void;
  sendFlagsChanged: () => void;
  restartCloudRegistration: () => void;
  restartCollectors: () => void;
};

const COLLECTOR_TOGGLE_KEYS = [
  "collectClaudeEnabled",
  "collectCursorEnabled",
  "collectCopilotEnabled",
  "collectGrokEnabled",
] as const;

const DATA_SYNC_LEVEL_DERIVED_CONSENT_KEYS = [
  DESKTOP_TRANSCRIPT_SYNC_FEATURE_FLAG_KEY,
  "syncObservabilityTier",
] as const satisfies readonly (keyof DesktopSettings)[];

const UPDATE_SETTINGS_STRIPPED_KEYS = [
  ...DATA_SYNC_LEVEL_DERIVED_CONSENT_KEYS,
] as const satisfies readonly (keyof DesktopSettings)[];

function buildNextUpdatePartial(
  partial: UpdateSettingsPayload,
  isGoldenMode: boolean
): UpdateSettingsPayload {
  const nextPartial: UpdateSettingsPayload = { ...partial };
  for (const strippedKey of UPDATE_SETTINGS_STRIPPED_KEYS) {
    if (strippedKey in nextPartial) {
      delete (nextPartial as Record<string, unknown>)[strippedKey];
    }
  }
  if (isGoldenMode) {
    nextPartial.cloudConnectionEnabled = undefined;
  }
  if (typeof partial.apiOrigin === "string") {
    nextPartial.apiOrigin = normalizeAndValidateOrigin(partial.apiOrigin);
  }
  if (typeof partial.webAppOrigin === "string") {
    nextPartial.webAppOrigin = normalizeWebAppOrigin(partial.webAppOrigin);
  }
  if (typeof partial.planExtractionEnabled === "boolean") {
    nextPartial.planExtractionEnabled = partial.planExtractionEnabled;
  }
  return nextPartial;
}

function applySettingsSideEffects(
  deps: SettingsIpcDeps,
  ctx: {
    nextPartial: UpdateSettingsPayload;
    currentSettings: DesktopSettings;
  }
): void {
  const { nextPartial, currentSettings } = ctx;
  if (typeof nextPartial.verboseLogging === "boolean") {
    gatewayLog.setVerbose(nextPartial.verboseLogging);
  }
  if (
    typeof nextPartial.cloudConnectionEnabled === "boolean" &&
    nextPartial.cloudConnectionEnabled !== deps.getCloudConnectionEnabled()
  ) {
    deps.setCloudConnectionEnabled(nextPartial.cloudConnectionEnabled);
  }
  const collectorToggleChanged = COLLECTOR_TOGGLE_KEYS.some((key) => {
    const next = nextPartial[key];
    return typeof next === "boolean" && next !== currentSettings[key];
  });
  if (collectorToggleChanged) {
    deps.restartCollectors();
  }
  deps.sendFlagsChanged();
  deps.restartCloudRegistration();
}

export function registerSettingsIpcHandlers(
  ipcMainLike: IpcMainLike,
  deps: SettingsIpcDeps
): void {
  ipcMainLike.handle(SettingsIpcChannel.GetSettings, () => {
    const settings = deps.settingsStore.getAll();
    return {
      ...settings,
      savedConfigs: settings.savedConfigs.map((config) => ({
        ...config,
        hasCloudApiKey: Boolean(deps.apiKeyStore.getProfileKey(config.id)),
      })),
    };
  });
  ipcMainLike.handle(SettingsIpcChannel.UpdateSettings, (event, rawPartial) => {
    assertTrustedIpcSender(deps.isTrustedSender, event);
    const partial = rawPartial as UpdateSettingsPayload;
    if ("binaryPaths" in partial) {
      throw new Error(
        `binaryPaths must be updated via ${BinaryPathsIpcChannel.PatchBinaryPaths}`
      );
    }
    const currentSettings = deps.settingsStore.getAll();
    const nextPartial = buildNextUpdatePartial(partial, deps.isGoldenMode());
    const selectedSandbox =
      typeof partial.sandboxBaseDirectory === "string"
        ? validateSandboxBaseDirectory(partial.sandboxBaseDirectory)
        : normalizeScopePath(currentSettings.sandboxBaseDirectory);
    if (typeof partial.sandboxBaseDirectory === "string") {
      nextPartial.sandboxBaseDirectory = selectedSandbox ?? undefined;
    }
    if (
      typeof partial.onboardingCompleted === "boolean" &&
      partial.onboardingCompleted &&
      !selectedSandbox
    ) {
      throw new Error("Complete onboarding requires a sandbox base directory");
    }

    const updatesOnboardingState = (
      [
        "sandboxBaseDirectory",
        "onboardingCompleted",
        "apiOrigin",
        "webAppOrigin",
      ] as const
    ).some((key) => key in partial);
    if (updatesOnboardingState) {
      deps.cancelManagedOnboardingForUserChange(
        "settings were updated manually"
      );
    }

    const updated = deps.settingsStore.update(
      nextPartial as Partial<DesktopSettings>
    );
    applySettingsSideEffects(deps, { nextPartial, currentSettings });
    return updated;
  });
}
