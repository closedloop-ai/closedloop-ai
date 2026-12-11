import {
  type DataSyncLevel,
  RECOMMENDED_DATA_SYNC_LEVEL,
} from "@repo/api/src/types/data-sync-level";
import { CLAUDE_CODE_OTEL_CAPTURE_FEATURE_FLAG_KEY } from "../../shared/claude-code-otel-capture-flag.js";
import {
  DEFAULT_DESKTOP_SETTINGS,
  type DesktopSettings,
  type SavedConfig,
  type SyncObservabilityTier,
} from "../../shared/contracts.js";
import {
  coercePersistedDataSyncLevel,
  dataSyncLevelToBooleans,
  reconcileDataSyncLevel,
} from "../../shared/data-sync-level.js";
import {
  FEATURE_FLAGS,
  FLAG_KEYS,
  type FlagKey,
  getFlagDefinition,
} from "../../shared/feature-flags.js";
import {
  normalizeScopePath,
  validateSandboxBaseDirectory,
} from "../../shared/sandbox-policy.js";
import type { SyncConsentRecord } from "../../shared/sync-consent.js";
import {
  createPersistentStore,
  type PersistentStore,
} from "../util/persistent-store.js";
import {
  type BinaryPaths,
  filterCurrentBinaryPaths,
  filterPersistedBinaryPaths,
  mergeBinaryPaths,
} from "./binary-paths.js";
import {
  normalizeAndValidateOrigin,
  normalizeWebAppOrigin,
} from "./origin-policy.js";
import {
  applySavedConfigManagedPatch,
  assertNameAvailable,
  clearSavedConfigManagedMetadata,
  createSavedConfig,
  DEFAULT_MANAGED_ONBOARDING_CONFIG_NAME,
  ensureSavedConfigGatewayId,
  getAvailableConfigName,
  isSavedConfig,
  type SaveConfigOptions,
  type SavedConfigConnectionPatch,
  type SavedConfigManagedPatch,
  type SavedConfigOriginsPatch,
  sanitizeSavedConfig,
  validateConfigName,
} from "./saved-config.js";
import { runSettingsMigrations } from "./settings-migrations.js";
import { SignOutCleanupStateStore } from "./sign-out-cleanup-state.js";

export type SettingsStoreOptions = {
  cwd?: string;
  name?: string;
};

export class SettingsStore {
  private readonly store: PersistentStore<DesktopSettings>;
  private readonly signOutCleanup: SignOutCleanupStateStore;

  constructor(options?: SettingsStoreOptions) {
    this.store = createPersistentStore<DesktopSettings>({
      name: options?.name ?? "desktop-settings",
      cwd: options?.cwd,
    });
    this.signOutCleanup = new SignOutCleanupStateStore({
      cwd: options?.cwd,
      name: options?.name
        ? `${options.name}-sign-out-cleanup`
        : "desktop-sign-out-cleanup",
    });

    runSettingsMigrations(this);
  }

  get rawStore(): PersistentStore<DesktopSettings> & {
    readonly store: Record<string, unknown>;
  } {
    return this.store as PersistentStore<DesktopSettings> & {
      readonly store: Record<string, unknown>;
    };
  }

  getAll(): DesktopSettings {
    const persisted = this.store.store;
    return {
      ...DEFAULT_DESKTOP_SETTINGS,
      ...persisted,
      dataSyncLevel: this.getDataSyncLevel(),
      binaryPaths: filterCurrentBinaryPaths(
        this.store.get("binaryPaths" as keyof DesktopSettings) as BinaryPaths
      ),
      savedConfigs: this.getSavedConfigs(),
    };
  }

  getApiOrigin(): string {
    return this.store.get("apiOrigin", DEFAULT_DESKTOP_SETTINGS.apiOrigin);
  }

  getWebAppOrigin(): string {
    return this.store.get(
      "webAppOrigin",
      DEFAULT_DESKTOP_SETTINGS.webAppOrigin
    );
  }

  getSandboxBaseDirectory(): string {
    return this.store.get(
      "sandboxBaseDirectory",
      DEFAULT_DESKTOP_SETTINGS.sandboxBaseDirectory
    );
  }

  getOnboardingCompleted(): boolean {
    return this.store.get(
      "onboardingCompleted",
      DEFAULT_DESKTOP_SETTINGS.onboardingCompleted
    );
  }

  getOnboardingPopupDismissedPermanent(): boolean {
    return this.store.get(
      "onboardingPopupDismissedPermanent",
      DEFAULT_DESKTOP_SETTINGS.onboardingPopupDismissedPermanent
    );
  }

  getDashboardWelcomeSeen(): boolean {
    return this.store.get(
      "dashboardWelcomeSeen",
      DEFAULT_DESKTOP_SETTINGS.dashboardWelcomeSeen
    );
  }

  getFlag(key: FlagKey): boolean {
    const def = getFlagDefinition(key);
    if (def.envOverride) {
      const envVal = process.env[def.envOverride];
      if (envVal === "1" || envVal === "true") {
        return true;
      }
      if (envVal === "0" || envVal === "false") {
        return false;
      }
    }
    return this.store.get(key as keyof DesktopSettings, def.default) as boolean;
  }

  setFlag(key: FlagKey, value: boolean): void {
    getFlagDefinition(key);
    this.store.set(key as keyof DesktopSettings, value);
  }

  getFlagSource(key: FlagKey): "env" | "user" | "default" {
    const def = getFlagDefinition(key);
    if (def.envOverride) {
      const envVal = process.env[def.envOverride];
      if (
        envVal === "1" ||
        envVal === "true" ||
        envVal === "0" ||
        envVal === "false"
      ) {
        return "env";
      }
    }
    const raw = this.store.store as unknown as Record<string, unknown>;
    if (key in raw) {
      return "user";
    }
    return "default";
  }

  getAllFlags(): Array<{
    key: FlagKey;
    value: boolean;
    source: "env" | "user" | "default";
  }> {
    return FEATURE_FLAGS.map((f) => ({
      key: f.key as FlagKey,
      value: this.getFlag(f.key as FlagKey),
      source: this.getFlagSource(f.key as FlagKey),
    }));
  }

  getCloudConnectionEnabled(): boolean {
    return this.getFlag("cloudConnectionEnabled");
  }

  getPlanExtractionEnabled(): boolean {
    return this.getFlag("planExtractionEnabled");
  }

  getCollectorEnabledState(): {
    claude: boolean;
    cursor: boolean;
    copilot: boolean;
    grok: boolean;
  } {
    return {
      claude: this.getFlag("collectClaudeEnabled"),
      cursor: this.getFlag("collectCursorEnabled"),
      copilot: this.getFlag("collectCopilotEnabled"),
      grok: this.getFlag("collectGrokEnabled"),
    };
  }

  getClaudeCodeOtelCaptureEnabled(): boolean {
    return this.getFlag(CLAUDE_CODE_OTEL_CAPTURE_FEATURE_FLAG_KEY);
  }

  getTranscriptSyncEnabled(): boolean {
    return this.getFlag("transcriptSyncEnabled");
  }

  getSyncObservabilityTier(): SyncObservabilityTier | null {
    return this.store.get(
      "syncObservabilityTier",
      DEFAULT_DESKTOP_SETTINGS.syncObservabilityTier
    );
  }

  setSyncObservabilityTier(tier: SyncObservabilityTier): void {
    this.store.set("syncObservabilityTier", tier);
  }

  hasSyncObservabilityTierBeenSet(): boolean {
    return this.store.has("syncObservabilityTier");
  }

  getSyncConsentOrganizationId(): string | null {
    return this.store.get(
      "syncConsentOrganizationId",
      DEFAULT_DESKTOP_SETTINGS.syncConsentOrganizationId
    );
  }

  hasSyncConsentOrganizationBinding(): boolean {
    return this.store.has("syncConsentOrganizationId");
  }

  setSyncConsentOrganizationId(organizationId: string | null): void {
    this.store.set("syncConsentOrganizationId", organizationId);
  }

  getSyncConsentRecord(): SyncConsentRecord {
    return {
      tier: this.getSyncObservabilityTier(),
      organizationId: this.getSyncConsentOrganizationId(),
      bound: this.hasSyncConsentOrganizationBinding(),
    };
  }

  clearSyncObservabilityTier(): void {
    this.store.set("syncObservabilityTier", null);
  }

  getSessionAnalysisAgreed(): boolean {
    return this.store.get("sessionAnalysisAgreed") === true;
  }

  recordSessionAnalysisAgreement(): void {
    this.store.set("sessionAnalysisAgreed", true);
  }

  getDataSyncLevel(): DataSyncLevel {
    const liveFlags = {
      cloudConnectionEnabled: this.getFlag("cloudConnectionEnabled"),
      transcriptSyncEnabled: this.getFlag("transcriptSyncEnabled"),
      syncObservabilityTier: this.getSyncObservabilityTier(),
    };
    const persisted = coercePersistedDataSyncLevel(
      this.store.get("dataSyncLevel", RECOMMENDED_DATA_SYNC_LEVEL),
      liveFlags
    );
    return reconcileDataSyncLevel(persisted, liveFlags);
  }

  setDataSyncLevel(level: DataSyncLevel): void {
    const derived = dataSyncLevelToBooleans(level);
    getFlagDefinition("cloudConnectionEnabled");
    getFlagDefinition("transcriptSyncEnabled");
    this.store.set({
      dataSyncLevel: level,
      cloudConnectionEnabled: derived.cloudConnectionEnabled,
      transcriptSyncEnabled: derived.transcriptSyncEnabled,
      syncObservabilityTier: derived.syncObservabilityTier,
    } as Partial<DesktopSettings>);
  }

  setSandboxBaseDirectory(sandboxBaseDirectory: string): void {
    this.store.set("sandboxBaseDirectory", sandboxBaseDirectory);
  }

  setOnboardingCompleted(onboardingCompleted: boolean): void {
    this.store.set("onboardingCompleted", onboardingCompleted);
  }

  setOnboardingPopupDismissedPermanent(
    onboardingPopupDismissedPermanent: boolean
  ): void {
    this.store.set(
      "onboardingPopupDismissedPermanent",
      onboardingPopupDismissedPermanent
    );
  }

  setDashboardWelcomeSeen(dashboardWelcomeSeen: boolean): void {
    this.store.set("dashboardWelcomeSeen", dashboardWelcomeSeen);
  }

  getAttributionEvidenceParsePolicyOrganizationId(): string | null {
    return this.store.get(
      "attributionEvidenceParsePolicyOrganizationId",
      DEFAULT_DESKTOP_SETTINGS.attributionEvidenceParsePolicyOrganizationId
    );
  }

  setAttributionEvidenceParsePolicyOrganizationId(onFor: string | null): void {
    this.store.set("attributionEvidenceParsePolicyOrganizationId", onFor);
  }

  getAttributionEvidenceResendEnqueued(): boolean {
    return this.store.get(
      "attributionEvidenceResendEnqueued",
      DEFAULT_DESKTOP_SETTINGS.attributionEvidenceResendEnqueued
    );
  }

  setAttributionEvidenceResendEnqueued(): void {
    this.store.set("attributionEvidenceResendEnqueued", true);
  }

  setCloudConnectionEnabled(cloudConnectionEnabled: boolean): void {
    this.setFlag("cloudConnectionEnabled", cloudConnectionEnabled);
  }

  setPlanExtractionEnabled(planExtractionEnabled: boolean): void {
    this.setFlag("planExtractionEnabled", planExtractionEnabled);
  }

  setApiOrigin(apiOrigin: string): void {
    this.store.set("apiOrigin", apiOrigin);
  }

  setWebAppOrigin(webAppOrigin: string): void {
    this.store.set("webAppOrigin", webAppOrigin);
  }

  getBinaryPaths(): BinaryPaths {
    return filterPersistedBinaryPaths(
      (this.store.get("binaryPaths" as keyof DesktopSettings) ??
        {}) as BinaryPaths
    );
  }

  patchBinaryPaths(patch: Record<string, string | null>): BinaryPaths {
    const merged = mergeBinaryPaths(this.getBinaryPaths(), patch);
    this.store.set(
      "binaryPaths" as keyof DesktopSettings,
      merged as DesktopSettings["binaryPaths"]
    );
    return filterCurrentBinaryPaths(merged);
  }

  getSavedConfigs(): SavedConfig[] {
    const rawConfigs = this.store.get(
      "savedConfigs",
      DEFAULT_DESKTOP_SETTINGS.savedConfigs
    ) as unknown;
    if (!Array.isArray(rawConfigs)) {
      this.setSavedConfigs([]);
      return [];
    }
    const validConfigs = rawConfigs.filter(isSavedConfig);
    const configs = validConfigs.map(sanitizeSavedConfig);
    const droppedInvalid = validConfigs.length !== rawConfigs.length;
    const sanitizedAny = configs.some(
      (config, index) => config !== validConfigs[index]
    );
    if (droppedInvalid || sanitizedAny) {
      this.setSavedConfigs(configs);
    }
    return configs;
  }

  setSavedConfigs(configs: SavedConfig[]): void {
    this.store.set("savedConfigs", configs);
  }

  getActiveConfigId(): string | null {
    return this.store.get(
      "activeConfigId",
      DEFAULT_DESKTOP_SETTINGS.activeConfigId
    );
  }

  setActiveConfigId(id: string | null): void {
    this.store.set("activeConfigId", id as DesktopSettings["activeConfigId"]);
  }

  getActiveConfig(): SavedConfig | null {
    const activeConfigId = this.getActiveConfigId();
    if (!activeConfigId) {
      return null;
    }
    return this.getSavedConfigs().find((c) => c.id === activeConfigId) ?? null;
  }

  findConfigByOrigins(
    apiOrigin: string,
    webAppOrigin: string
  ): SavedConfig | null {
    const configs = this.getSavedConfigs();
    return (
      configs.find(
        (c) => c.apiOrigin === apiOrigin && c.webAppOrigin === webAppOrigin
      ) ?? null
    );
  }

  ensureActiveConfigForCurrentOrigins(
    preferredName = DEFAULT_MANAGED_ONBOARDING_CONFIG_NAME
  ): SavedConfig {
    const apiOrigin = this.getApiOrigin();
    const webAppOrigin = this.getWebAppOrigin();

    const activeConfig = this.getActiveConfig();
    if (activeConfig) {
      return (
        this.updateActiveConfigOrigins({
          apiOrigin,
          webAppOrigin,
        }) ?? activeConfig
      );
    }

    const matchingConfig = this.findConfigByOrigins(apiOrigin, webAppOrigin);
    if (matchingConfig) {
      return this.applyConfig(matchingConfig.id, { applySandbox: false });
    }

    const savedConfig = this.saveConfig(
      getAvailableConfigName(this.getSavedConfigs(), preferredName)
    );
    return this.applyConfig(savedConfig.id, { applySandbox: false });
  }

  saveConfig(name: string, options?: SaveConfigOptions): SavedConfig {
    const trimmedName = validateConfigName(name);
    const configs = this.getSavedConfigs();
    assertNameAvailable(configs, trimmedName);
    const config = createSavedConfig(
      trimmedName,
      {
        apiOrigin: this.getApiOrigin(),
        webAppOrigin: this.getWebAppOrigin(),
      },
      options
    );
    configs.push(config);
    this.setSavedConfigs(configs);
    return config;
  }

  listConfigs(): SavedConfig[] {
    return this.getSavedConfigs();
  }

  deleteConfig(id: string): { wasActive: boolean } {
    const configs = this.getSavedConfigs();
    const index = configs.findIndex((c) => c.id === id);
    if (index === -1) {
      return { wasActive: false };
    }
    const activeConfigId = this.getActiveConfigId();
    const wasActive = activeConfigId === id;
    configs.splice(index, 1);
    this.setSavedConfigs(configs);
    if (wasActive) {
      this.setActiveConfigId(null);
    }
    return { wasActive };
  }

  isGatewayIdReferenced(
    gatewayId: string | null | undefined,
    options: { activeRuntimeGatewayId?: string | null } = {}
  ): boolean {
    const normalizedGatewayId = gatewayId?.trim();
    if (!normalizedGatewayId) {
      return false;
    }
    if (options.activeRuntimeGatewayId?.trim() === normalizedGatewayId) {
      return true;
    }
    return this.getSavedConfigs().some(
      (config) => config.gatewayId?.trim() === normalizedGatewayId
    );
  }

  renameConfig(id: string, name: string): void {
    const trimmedName = validateConfigName(name);
    const configs = this.getSavedConfigs();
    const index = configs.findIndex((c) => c.id === id);
    if (index === -1) {
      throw new Error(`Config not found: ${id}`);
    }
    assertNameAvailable(configs, trimmedName, id);
    configs[index] = { ...configs[index], name: trimmedName };
    this.setSavedConfigs(configs);
  }

  updateConfigConnection(
    id: string,
    patch: SavedConfigConnectionPatch
  ): SavedConfig {
    const configs = this.getSavedConfigs();
    const index = configs.findIndex((c) => c.id === id);
    if (index === -1) {
      throw new Error(`Config not found: ${id}`);
    }
    const updates: Partial<SavedConfig> = {};
    if (patch.name !== undefined) {
      const trimmedName = validateConfigName(patch.name);
      assertNameAvailable(configs, trimmedName, id);
      updates.name = trimmedName;
    }
    if (patch.apiOrigin !== undefined) {
      updates.apiOrigin = normalizeAndValidateOrigin(patch.apiOrigin);
    }
    if (patch.webAppOrigin !== undefined) {
      updates.webAppOrigin = normalizeWebAppOrigin(patch.webAppOrigin);
    }
    if (patch.gatewayPort !== undefined) {
      updates.gatewayPort = patch.gatewayPort;
    }
    if (patch.computeTarget !== undefined) {
      updates.computeTarget = patch.computeTarget;
    }
    if (patch.sandboxBaseDirectory !== undefined) {
      updates.sandboxBaseDirectory = validateSandboxBaseDirectory(
        patch.sandboxBaseDirectory
      );
    }
    configs[index] = { ...configs[index], ...updates };
    this.setSavedConfigs(configs);
    return configs[index];
  }

  applyConfig(id: string, options?: { applySandbox?: boolean }): SavedConfig {
    const configs = this.getSavedConfigs();
    const config = configs.find((c) => c.id === id);
    if (!config) {
      throw new Error(`Config not found: ${id}`);
    }
    const normalizedApiOrigin = normalizeAndValidateOrigin(config.apiOrigin);
    const normalizedWebAppOrigin = normalizeWebAppOrigin(config.webAppOrigin);
    this.setApiOrigin(normalizedApiOrigin);
    this.setWebAppOrigin(normalizedWebAppOrigin);
    if (
      options?.applySandbox !== false &&
      normalizeScopePath(config.sandboxBaseDirectory)
    ) {
      this.setSandboxBaseDirectory(
        validateSandboxBaseDirectory(config.sandboxBaseDirectory)
      );
    }
    this.setActiveConfigId(id);
    return config;
  }

  ensureConfigGatewayId(id: string): SavedConfig {
    const configs = this.getSavedConfigs();
    const index = configs.findIndex((c) => c.id === id);
    if (index === -1) {
      throw new Error(`Config not found: ${id}`);
    }
    configs[index] = ensureSavedConfigGatewayId(configs[index]);
    this.setSavedConfigs(configs);
    return configs[index];
  }

  updateConfigManagedMetadata(
    id: string,
    patch: SavedConfigManagedPatch
  ): SavedConfig {
    const configs = this.getSavedConfigs();
    const index = configs.findIndex((c) => c.id === id);
    if (index === -1) {
      throw new Error(`Config not found: ${id}`);
    }
    const updated = applySavedConfigManagedPatch(configs[index], patch);
    if (updated !== configs[index]) {
      configs[index] = updated;
      this.setSavedConfigs(configs);
    }
    return updated;
  }

  updateActiveConfigManagedMetadata(
    patch: SavedConfigManagedPatch
  ): SavedConfig | null {
    const activeConfigId = this.getActiveConfigId();
    if (!activeConfigId) {
      return null;
    }
    return this.updateConfigManagedMetadata(activeConfigId, patch);
  }

  clearAllConfigManagedMetadata(): void {
    this.setSavedConfigs(
      this.getSavedConfigs().map(clearSavedConfigManagedMetadata)
    );
  }

  hasAnyConfigManagedMetadata(): boolean {
    return this.getSavedConfigs().some(
      (config) => clearSavedConfigManagedMetadata(config) !== config
    );
  }

  getSignOutCleanupState(): SignOutCleanupStateStore {
    return this.signOutCleanup;
  }

  updateActiveConfigOrigins(
    patch: SavedConfigOriginsPatch
  ): SavedConfig | null {
    const activeConfigId = this.getActiveConfigId();
    if (!activeConfigId) {
      return null;
    }
    const configs = this.getSavedConfigs();
    const index = configs.findIndex((c) => c.id === activeConfigId);
    if (index === -1) {
      throw new Error(`Config not found: ${activeConfigId}`);
    }
    configs[index] = {
      ...configs[index],
      apiOrigin: normalizeAndValidateOrigin(patch.apiOrigin),
      webAppOrigin: normalizeWebAppOrigin(patch.webAppOrigin),
    };
    this.setSavedConfigs(configs);
    return configs[index];
  }

  update(partial: Partial<DesktopSettings>): DesktopSettings {
    if (typeof partial.sandboxBaseDirectory === "string") {
      this.store.set("sandboxBaseDirectory", partial.sandboxBaseDirectory);
    }
    if (typeof partial.onboardingCompleted === "boolean") {
      this.store.set("onboardingCompleted", partial.onboardingCompleted);
    }
    if (typeof partial.onboardingPopupDismissedPermanent === "boolean") {
      this.store.set(
        "onboardingPopupDismissedPermanent",
        partial.onboardingPopupDismissedPermanent
      );
    }
    for (const key of FLAG_KEYS) {
      const val = (partial as Record<string, unknown>)[key];
      if (typeof val === "boolean") {
        this.setFlag(key as FlagKey, val);
      }
    }
    if (typeof partial.apiOrigin === "string") {
      this.store.set("apiOrigin", partial.apiOrigin);
    }
    if (typeof partial.webAppOrigin === "string") {
      this.store.set("webAppOrigin", partial.webAppOrigin);
    }
    if (
      partial.syncObservabilityTier === null ||
      typeof partial.syncObservabilityTier === "string"
    ) {
      this.store.set("syncObservabilityTier", partial.syncObservabilityTier);
    }
    return this.getAll();
  }

  getManagedKeyHintDismissedAt(): string | null {
    return this.store.get("managedKeyHintDismissedAt", null);
  }

  setManagedKeyHintDismissedAt(value: string | null): void {
    this.store.set("managedKeyHintDismissedAt", value);
  }

  getManagedKeyHintLastSeenProvenance():
    | "DESKTOP_MANAGED"
    | "USER_CREATED"
    | null {
    return this.store.get("managedKeyHintLastSeenProvenance", null);
  }

  setManagedKeyHintLastSeenProvenance(
    value: "DESKTOP_MANAGED" | "USER_CREATED" | null
  ): void {
    this.store.set("managedKeyHintLastSeenProvenance", value);
  }
}
