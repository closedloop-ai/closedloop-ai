import { randomUUID } from "node:crypto";
import type { ApiKeyProvenance, SavedConfig } from "../../shared/contracts.js";
import { validateSandboxBaseDirectory } from "../../shared/sandbox-policy.js";
import {
  normalizeAndValidateOrigin,
  normalizeWebAppOrigin,
} from "./origin-policy.js";

export type SavedConfigManagedPatch = Partial<
  Pick<
    SavedConfig,
    | "apiKeySource"
    | "gatewayId"
    | "gatewayPublicKeyPem"
    | "desktopSecurityUpgradeProtocolVersion"
    | "lastComputeTargetId"
    | "lastComputeTargetEnvironmentKey"
    | "desktopSecurityPromptDismissedAt"
    | "pendingOnboardingAttemptId"
  >
>;

export type SavedConfigOriginsPatch = Pick<
  SavedConfig,
  "apiOrigin" | "webAppOrigin"
>;

export type SavedConfigSnapshot = {
  gatewayPort?: number | null;
  computeTarget?: string | null;
};

export type SaveConfigOptions = SavedConfigSnapshot &
  Partial<SavedConfigOriginsPatch> &
  Partial<Pick<SavedConfig, "sandboxBaseDirectory">>;

type SavedConfigDefaults = Pick<SavedConfig, "apiOrigin" | "webAppOrigin">;

export type SavedConfigConnectionPatch = Partial<
  Pick<SavedConfig, "name" | "sandboxBaseDirectory"> &
    SavedConfigOriginsPatch &
    SavedConfigSnapshot
>;

export const DEFAULT_MANAGED_ONBOARDING_CONFIG_NAME = "Default";

export const SavedConfigManagedField = {
  ApiKeySource: "apiKeySource",
  GatewayId: "gatewayId",
  GatewayPublicKeyPem: "gatewayPublicKeyPem",
  DesktopSecurityUpgradeProtocolVersion:
    "desktopSecurityUpgradeProtocolVersion",
  LastComputeTargetId: "lastComputeTargetId",
  LastComputeTargetEnvironmentKey: "lastComputeTargetEnvironmentKey",
  DesktopSecurityPromptDismissedAt: "desktopSecurityPromptDismissedAt",
  PendingOnboardingAttemptId: "pendingOnboardingAttemptId",
} as const;

export function clearSavedConfigManagedMetadata(
  config: SavedConfig
): SavedConfig {
  const cleared = { ...config };
  let changed = false;
  for (const field of Object.values(SavedConfigManagedField)) {
    if (Object.hasOwn(cleared, field)) {
      Reflect.deleteProperty(cleared, field);
      changed = true;
    }
  }
  return changed ? cleared : config;
}

export function ensureSavedConfigGatewayId(config: SavedConfig): SavedConfig {
  if (config.gatewayId && isUuidV4(config.gatewayId)) {
    return config;
  }
  return {
    ...config,
    gatewayId: randomUUID(),
    desktopSecurityUpgradeProtocolVersion: 1,
  };
}

export function applySavedConfigManagedPatch(
  config: SavedConfig,
  patch: SavedConfigManagedPatch
): SavedConfig {
  const changed = Object.entries(patch).some(
    ([key, value]) => config[key as keyof SavedConfig] !== value
  );
  return changed ? { ...config, ...patch } : config;
}

export function createSavedConfig(
  name: string,
  defaults: SavedConfigDefaults,
  options?: SaveConfigOptions
): SavedConfig {
  return {
    id: randomUUID(),
    name,
    apiOrigin:
      options?.apiOrigin === undefined
        ? defaults.apiOrigin
        : normalizeAndValidateOrigin(options.apiOrigin),
    webAppOrigin:
      options?.webAppOrigin === undefined
        ? defaults.webAppOrigin
        : normalizeWebAppOrigin(options.webAppOrigin),
    apiKeySource: "USER_CREATED",
    gatewayPort: options?.gatewayPort ?? null,
    computeTarget: options?.computeTarget ?? null,
    ...(options?.sandboxBaseDirectory === undefined
      ? {}
      : {
          sandboxBaseDirectory: validateSandboxBaseDirectory(
            options.sandboxBaseDirectory
          ),
        }),
  };
}

const UUID_V4_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function shouldShowManagedKeyHint(
  provenance: ApiKeyProvenance | null,
  dismissedAt: string | null,
  lastSeenProvenance: "DESKTOP_MANAGED" | "USER_CREATED" | null
): boolean {
  if (provenance === "DESKTOP_MANAGED") {
    return false;
  }
  if (dismissedAt === null) {
    return true;
  }
  return lastSeenProvenance === "DESKTOP_MANAGED";
}

export function isSavedConfig(value: unknown): value is SavedConfig {
  if (!(value && typeof value === "object")) {
    return false;
  }
  const config = value as Partial<Record<keyof SavedConfig, unknown>>;
  return (
    typeof config.id === "string" &&
    typeof config.name === "string" &&
    typeof config.apiOrigin === "string" &&
    typeof config.webAppOrigin === "string"
  );
}

export function sanitizeSavedConfig(config: SavedConfig): SavedConfig {
  return sanitizePersistedComputeTarget(sanitizeSandboxBaseDirectory(config));
}

export function isUuidV4(value: string): boolean {
  return UUID_V4_RE.test(value);
}

export function validateConfigName(name: string): string {
  const trimmed = typeof name === "string" ? name.trim() : "";
  if (!trimmed) {
    throw new Error("Config name is required");
  }
  if (trimmed.length > 200) {
    throw new Error("Config name must be 200 characters or fewer");
  }
  return trimmed;
}

export function assertNameAvailable(
  configs: SavedConfig[],
  name: string,
  excludeId?: string
): void {
  const normalized = name.trim().toLocaleLowerCase();
  const clash = configs.find(
    (c) =>
      c.id !== excludeId && c.name.trim().toLocaleLowerCase() === normalized
  );
  if (clash) {
    throw new Error(`A config named "${clash.name}" already exists`);
  }
}

export function getAvailableConfigName(
  configs: SavedConfig[],
  preferredName: string
): string {
  const baseName = validateConfigName(preferredName);
  const usedNames = new Set(
    configs.map((config) => config.name.trim().toLocaleLowerCase())
  );
  if (!usedNames.has(baseName.toLocaleLowerCase())) {
    return baseName;
  }
  for (let suffix = 2; suffix < 1000; suffix += 1) {
    const candidate = `${baseName} ${suffix}`;
    if (!usedNames.has(candidate.toLocaleLowerCase())) {
      return candidate;
    }
  }
  throw new Error(`No available config name for "${baseName}"`);
}

export function reconcileManagedApiKeySources(configs: SavedConfig[]): {
  configs: SavedConfig[];
  changed: boolean;
} {
  let changed = false;
  const reconciled = configs.map((config) => {
    const hasManagedIdentity =
      typeof config.gatewayId === "string" &&
      isUuidV4(config.gatewayId) &&
      typeof config.gatewayPublicKeyPem === "string" &&
      config.gatewayPublicKeyPem.includes("BEGIN PUBLIC KEY");
    const apiKeySource: SavedConfig["apiKeySource"] =
      config.apiKeySource === "DESKTOP_MANAGED" && hasManagedIdentity
        ? "DESKTOP_MANAGED"
        : "USER_CREATED";
    if (config.apiKeySource !== apiKeySource) {
      changed = true;
      return { ...config, apiKeySource };
    }
    return config;
  });
  return { configs: reconciled, changed };
}

function sanitizeSandboxBaseDirectory(config: SavedConfig): SavedConfig {
  const { sandboxBaseDirectory } = config;
  if (
    typeof sandboxBaseDirectory === "string" &&
    sandboxBaseDirectory.trim().length > 0
  ) {
    return config;
  }
  if (sandboxBaseDirectory === undefined) {
    return config;
  }
  const { sandboxBaseDirectory: _dropped, ...rest } = config;
  return rest;
}

function sanitizePersistedComputeTarget(config: SavedConfig): SavedConfig {
  const { lastComputeTargetId, lastComputeTargetEnvironmentKey, ...rest } =
    config;
  if (
    isNullableString(lastComputeTargetId) &&
    isNullableString(lastComputeTargetEnvironmentKey)
  ) {
    return config;
  }
  return rest;
}

function isNullableString(value: unknown): boolean {
  return value === undefined || value === null || typeof value === "string";
}
