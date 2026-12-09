import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { RECOMMENDED_DATA_SYNC_LEVEL } from "@repo/api/src/types/data-sync-level";
import type {
  DesktopSettings,
  SavedConfig,
  SyncObservabilityTier,
} from "../../shared/contracts.js";
import { DEFAULT_DESKTOP_SETTINGS } from "../../shared/contracts.js";
import type { LegacyDataSyncFlags } from "../../shared/data-sync-level.js";
import {
  dataSyncLevelToBooleans,
  legacyFlagsToDataSyncLevel,
} from "../../shared/data-sync-level.js";
import type { FlagKey } from "../../shared/feature-flags.js";
import { RETIRED_LABS_SETTING_KEYS } from "./labs-setting-key-ledger.js";
import { normalizeAndValidateOrigin } from "./origin-policy.js";
import { reconcileManagedApiKeySources } from "./saved-config.js";

export type SettingsMigrationTarget = {
  readonly rawStore: {
    readonly store: Record<string, unknown>;
    get<Key extends keyof DesktopSettings>(
      key: Key,
      defaultValue?: DesktopSettings[Key]
    ): DesktopSettings[Key];
    set<Key extends keyof DesktopSettings>(
      key: Key,
      value: DesktopSettings[Key]
    ): void;
    set(values: Partial<DesktopSettings>): void;
    delete(key: keyof DesktopSettings): void;
  };
  getFlag(key: FlagKey): boolean;
  setFlag(key: FlagKey, value: boolean): void;
  getSyncObservabilityTier(): SyncObservabilityTier | null;
  getSavedConfigs(): SavedConfig[];
  setSavedConfigs(configs: SavedConfig[]): void;
};

export function runSettingsMigrations(target: SettingsMigrationTarget): void {
  const store = target.rawStore;
  const firstLaunch = Object.keys(store.store).length === 0;
  if (firstLaunch) {
    seedRecommendedDataSyncLevel(target, RECOMMENDED_DATA_SYNC_LEVEL);
  }
  removeRetiredKeys(store);
  removeRetiredScheduledTasksShadow(store);

  const raw = store.store;
  migrateOriginRename(store, raw);
  migrateSavedConfigsInit(store, raw);
  removeRetiredRelayOrigin(target);
  migrateSavedConfigManagedFields(target);
  migrateDataSyncLevel(target, raw, firstLaunch);
}

function removeRetiredKeys(store: SettingsMigrationTarget["rawStore"]): void {
  if ("allowedDirectories" in store.store) {
    store.delete("allowedDirectories" as keyof DesktopSettings);
  }
  if ("agentDashboardDesignSystemEnabled" in store.store) {
    store.delete("agentDashboardDesignSystemEnabled" as keyof DesktopSettings);
  }
  if ("agentSessionChunkedSyncEnabled" in store.store) {
    store.delete("agentSessionChunkedSyncEnabled" as keyof DesktopSettings);
  }
  if ("agentMonitorEnabled" in store.store) {
    store.delete("agentMonitorEnabled" as keyof DesktopSettings);
  }
  if ("read-source-indicator" in store.store) {
    store.delete("read-source-indicator" as keyof DesktopSettings);
  }
  if ("sessions-codex-runtime-metadata" in store.store) {
    store.delete("sessions-codex-runtime-metadata" as keyof DesktopSettings);
  }
  if ("agents" in store.store) {
    store.delete("agents" as keyof DesktopSettings);
  }
  if ("agents-show-tools-mcps-hooks" in store.store) {
    store.delete("agents-show-tools-mcps-hooks" as keyof DesktopSettings);
  }
  if ("aiImpactCardEnabled" in store.store) {
    store.delete("aiImpactCardEnabled" as keyof DesktopSettings);
  }
  if ("branches-hide-cruft" in store.store) {
    store.delete("branches-hide-cruft" as keyof DesktopSettings);
  }
  if ("desktopFirstPartyAuthEnabled" in store.store) {
    store.delete("desktopFirstPartyAuthEnabled" as keyof DesktopSettings);
  }
  if ("unified-auth-onboarding" in store.store) {
    store.delete("unified-auth-onboarding" as keyof DesktopSettings);
  }
  if ("session-comments-rail-collapse" in store.store) {
    store.delete("session-comments-rail-collapse" as keyof DesktopSettings);
  }
  if ("pack-extended-content-kinds" in store.store) {
    store.delete("pack-extended-content-kinds" as keyof DesktopSettings);
  }
  if (!store.get("agentCollaborationNetworkResidueCleared", false)) {
    store.delete("agent-collaboration-network" as keyof DesktopSettings);
    store.set("agentCollaborationNetworkResidueCleared", true);
  }
  if ("compute-target-sync-semantics" in store.store) {
    store.delete("compute-target-sync-semantics" as keyof DesktopSettings);
  }
  if ("honest-sync-copy" in store.store) {
    store.delete("honest-sync-copy" as keyof DesktopSettings);
  }
  for (const retiredKey of RETIRED_LABS_SETTING_KEYS) {
    if (retiredKey in store.store) {
      store.delete(retiredKey as keyof DesktopSettings);
    }
  }
}

function migrateOriginRename(
  store: SettingsMigrationTarget["rawStore"],
  raw: Record<string, unknown>
): void {
  const hadAuthApiOrigin = "authApiOrigin" in raw;
  const oldAuthApiOrigin = raw.authApiOrigin as string | undefined;
  const preRenameStore =
    !("relayOrigin" in raw || "savedConfigs" in raw) &&
    typeof raw.apiOrigin === "string";

  if (preRenameStore) {
    let apiOrigin = DEFAULT_DESKTOP_SETTINGS.apiOrigin;
    if (hadAuthApiOrigin && typeof oldAuthApiOrigin === "string") {
      try {
        apiOrigin = normalizeAndValidateOrigin(oldAuthApiOrigin);
      } catch {}
    }
    store.set({ apiOrigin, savedConfigs: [] });
  }

  if (hadAuthApiOrigin) {
    store.delete("authApiOrigin" as keyof DesktopSettings);
  }
}

function migrateSavedConfigsInit(
  store: SettingsMigrationTarget["rawStore"],
  raw: Record<string, unknown>
): void {
  if (!Array.isArray(raw.savedConfigs)) {
    store.set("savedConfigs", []);
  }
  if (!("activeConfigId" in raw)) {
    store.set("activeConfigId", null as DesktopSettings["activeConfigId"]);
  }
}

function migrateDataSyncLevel(
  target: SettingsMigrationTarget,
  raw: Record<string, unknown>,
  firstLaunch: boolean
): void {
  const tierAbsent = !("syncObservabilityTier" in raw);
  const onboardingCompleted = raw.onboardingCompleted === true;

  if (firstLaunch) {
    return;
  }

  if (tierAbsent) {
    target.rawStore.set("syncObservabilityTier", null);
  }
  if ("dataSyncLevel" in raw && raw.dataSyncLevel != null) {
    return;
  }

  const hasLegacyFlags =
    "cloudConnectionEnabled" in raw ||
    "transcriptSyncEnabled" in raw ||
    "syncObservabilityTier" in raw;
  if (!(hasLegacyFlags || onboardingCompleted)) {
    return;
  }

  if (hasLegacyFlags) {
    const level = legacyFlagsToDataSyncLevel(liveLegacyFlags(target));
    const derived = dataSyncLevelToBooleans(level);
    target.rawStore.set("dataSyncLevel", level);
    target.setFlag("cloudConnectionEnabled", derived.cloudConnectionEnabled);
    target.setFlag("transcriptSyncEnabled", derived.transcriptSyncEnabled);
  }
}

function seedRecommendedDataSyncLevel(
  target: SettingsMigrationTarget,
  level: DataSyncLevel
): void {
  const derived = dataSyncLevelToBooleans(level);
  const seed: Partial<DesktopSettings> = {
    dataSyncLevel: level,
    syncObservabilityTier: null,
  };
  for (const [key, value] of [
    ["cloudConnectionEnabled", derived.cloudConnectionEnabled],
    ["transcriptSyncEnabled", derived.transcriptSyncEnabled],
  ] as const) {
    if (target.getFlag(key) !== value) {
      seed[key] = value;
    }
  }
  target.rawStore.set(seed);
}

function liveLegacyFlags(target: SettingsMigrationTarget): LegacyDataSyncFlags {
  return {
    cloudConnectionEnabled: target.getFlag("cloudConnectionEnabled"),
    transcriptSyncEnabled: target.getFlag("transcriptSyncEnabled"),
    syncObservabilityTier: target.getSyncObservabilityTier(),
  };
}

function migrateSavedConfigManagedFields(
  target: SettingsMigrationTarget
): void {
  const { configs, changed } = reconcileManagedApiKeySources(
    target.getSavedConfigs()
  );
  if (changed) {
    target.setSavedConfigs(configs);
  }
}

function removeRetiredRelayOrigin(target: SettingsMigrationTarget): void {
  if (RETIRED_RELAY_ORIGIN_KEY in target.rawStore.store) {
    target.rawStore.delete(RETIRED_RELAY_ORIGIN_KEY as keyof DesktopSettings);
  }
  const configs = target.getSavedConfigs();
  if (
    configs.some((config) => Object.hasOwn(config, RETIRED_RELAY_ORIGIN_KEY))
  ) {
    target.setSavedConfigs(configs.map(withoutRetiredRelayOrigin));
  }
}

function withoutRetiredRelayOrigin(config: SavedConfig): SavedConfig {
  if (!Object.hasOwn(config, RETIRED_RELAY_ORIGIN_KEY)) {
    return config;
  }
  const stripped = { ...config };
  Reflect.deleteProperty(stripped, RETIRED_RELAY_ORIGIN_KEY);
  return stripped;
}

const RETIRED_RELAY_ORIGIN_KEY = "relayOrigin";

function removeRetiredScheduledTasksShadow(
  store: SettingsMigrationTarget["rawStore"]
): void {
  if ("scheduledTasks" in store.store) {
    store.delete("scheduledTasks" as keyof DesktopSettings);
  }
}
