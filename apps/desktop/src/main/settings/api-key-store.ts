import type { ApiKeyProvenance as ApiKeyProvenanceFromContracts } from "../../shared/contracts.js";
import {
  getElectronSafeStorage,
  type SafeStorageLike,
} from "../util/electron-safe-storage.js";
import {
  createPersistentStore,
  type PersistentStore,
} from "../util/persistent-store.js";

export type { SafeStorageLike } from "../util/electron-safe-storage.js";

type SecretsSchema = {
  encryptedApiKey?: string;
  apiKeyProvenance?: ApiKeyProvenance;
  existingUserSyncPromptDismissed?: string;
  environmentApiKeySuppressed?: string;
  [key: string]: string | undefined;
};

const SYNC_PROMPT_DISMISSED_KEY = "existingUserSyncPromptDismissed";
const SYNC_PROMPT_DISMISSED_VALUE = "1";
const ENVIRONMENT_KEY_SUPPRESSED_KEY = "environmentApiKeySuppressed";
const ENVIRONMENT_KEY_SUPPRESSED_VALUE = "1";
const PROFILE_SECRET_KEY_PREFIX = "profile:";

export type ApiKeyProvenance = ApiKeyProvenanceFromContracts;

export type ApiKeyRecord = {
  apiKey: string;
  provenance: ApiKeyProvenance;
};

export type ApiKeyStatus = {
  hasApiKey: boolean;
  source: "safeStorage" | "environment" | "none";
  environmentVariable?: "CLOSEDLOOP_API_KEY" | "SYMPHONY_API_KEY";
  provenance?: ApiKeyProvenance;
};

export type ApiKeyStoreOptions = {
  cwd?: string;
  name?: string;
  safeStorage?: SafeStorageLike;
};

export class ApiKeyStore {
  private readonly store: PersistentStore<SecretsSchema>;
  private readonly safeStorage: SafeStorageLike;
  private readonly listeners = new Set<() => void>();

  constructor(options?: ApiKeyStoreOptions) {
    this.store = createPersistentStore<SecretsSchema>({
      name: options?.name ?? "desktop-secrets",
      cwd: options?.cwd,
    });
    this.safeStorage = getElectronSafeStorage(
      options?.safeStorage,
      "ApiKeyStore"
    );
  }

  getApiKey(): string | null {
    return this.getApiKeyRecord()?.apiKey ?? null;
  }

  getApiKeyRecord(): ApiKeyRecord | null {
    const encryptedApiKey = this.store.get("encryptedApiKey");
    if (!encryptedApiKey) {
      const envApiKey = this.getEnvironmentApiKey();
      return envApiKey
        ? { apiKey: envApiKey.value, provenance: "USER_CREATED" }
        : null;
    }

    if (!this.safeStorage.isEncryptionAvailable()) {
      return null;
    }

    try {
      return {
        apiKey: this.safeStorage.decryptString(
          Buffer.from(encryptedApiKey, "base64")
        ),
        provenance: this.getStoredApiKeyProvenance(),
      };
    } catch {
      return null;
    }
  }

  getApiKeyProvenance(): ApiKeyProvenance | null {
    return this.getApiKeyRecord()?.provenance ?? null;
  }

  getStatus(): ApiKeyStatus {
    const encryptedApiKey = this.store.get("encryptedApiKey");
    if (encryptedApiKey) {
      const decrypted = this.getApiKey();
      return {
        hasApiKey: Boolean(decrypted),
        source: decrypted ? "safeStorage" : "none",
        provenance: decrypted ? this.getStoredApiKeyProvenance() : undefined,
      };
    }

    const envApiKey = this.getEnvironmentApiKey();
    if (envApiKey) {
      return {
        hasApiKey: true,
        source: "environment",
        environmentVariable: envApiKey.environmentVariable,
        provenance: "USER_CREATED",
      };
    }

    return {
      hasApiKey: false,
      source: "none",
    };
  }

  getApiKeyDiagnostic(): "available" | "missing" | "undecryptable" {
    const encryptedApiKey = this.store.get("encryptedApiKey");
    if (encryptedApiKey) {
      const decrypted = this.getApiKey();
      return decrypted ? "available" : "undecryptable";
    }
    const envApiKey = this.getEnvironmentApiKey();
    return envApiKey ? "available" : "missing";
  }

  setApiKey(
    apiKey: string,
    provenance: ApiKeyProvenance = "USER_CREATED"
  ): void {
    if (!this.safeStorage.isEncryptionAvailable()) {
      throw new Error("safeStorage is not available on this system");
    }

    const encrypted = this.safeStorage.encryptString(apiKey);
    this.store.set("encryptedApiKey", encrypted.toString("base64"));
    this.store.set("apiKeyProvenance", provenance);
    this.store.delete(ENVIRONMENT_KEY_SUPPRESSED_KEY);
    this.notifyApiKeyChanged();
  }

  clearApiKey(): void {
    this.store.delete("encryptedApiKey");
    this.store.delete("apiKeyProvenance");
    this.store.delete(SYNC_PROMPT_DISMISSED_KEY);
    this.notifyApiKeyChanged();
  }

  clearAllPersistedApiKeyMaterial(): void {
    this.store.delete("encryptedApiKey");
    this.store.delete("apiKeyProvenance");
    this.store.delete(SYNC_PROMPT_DISMISSED_KEY);
    for (const key of Object.keys(this.store.store)) {
      if (key.startsWith(PROFILE_SECRET_KEY_PREFIX)) {
        this.store.delete(key as keyof SecretsSchema);
      }
    }
    this.store.set(
      ENVIRONMENT_KEY_SUPPRESSED_KEY,
      ENVIRONMENT_KEY_SUPPRESSED_VALUE
    );
    this.notifyApiKeyChanged();
  }

  hasPersistedApiKeyMaterial(): boolean {
    if (
      this.store.has("encryptedApiKey") ||
      this.store.has("apiKeyProvenance")
    ) {
      return true;
    }
    return Object.keys(this.store.store).some((key) =>
      key.startsWith(PROFILE_SECRET_KEY_PREFIX)
    );
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notifyApiKeyChanged(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {}
    }
  }

  hasDismissedSyncPrompt(): boolean {
    return (
      this.store.get(SYNC_PROMPT_DISMISSED_KEY) === SYNC_PROMPT_DISMISSED_VALUE
    );
  }

  dismissSyncPrompt(): void {
    this.store.set(SYNC_PROMPT_DISMISSED_KEY, SYNC_PROMPT_DISMISSED_VALUE);
  }

  saveProfileKey(
    profileId: string,
    key: string,
    provenance: ApiKeyProvenance = "USER_CREATED"
  ): void {
    if (!this.safeStorage.isEncryptionAvailable()) {
      throw new Error("safeStorage is not available on this system");
    }
    const encrypted = this.safeStorage.encryptString(key);
    this.store.set(`profile:${profileId}`, encrypted.toString("base64"));
    this.store.set(`profile:${profileId}:provenance`, provenance);
  }

  getProfileKey(profileId: string): string | null {
    return this.getProfileKeyRecord(profileId)?.apiKey ?? null;
  }

  getProfileKeyRecord(profileId: string): ApiKeyRecord | null {
    const encryptedValue = this.store.get(
      `profile:${profileId}` as keyof SecretsSchema
    );
    if (!encryptedValue) {
      return null;
    }
    if (!this.safeStorage.isEncryptionAvailable()) {
      return null;
    }
    try {
      return {
        apiKey: this.safeStorage.decryptString(
          Buffer.from(encryptedValue, "base64")
        ),
        provenance: this.getProfileKeyProvenance(profileId),
      };
    } catch {
      return null;
    }
  }

  getProfileKeyProvenance(profileId: string): ApiKeyProvenance {
    const raw = this.store.get(
      `profile:${profileId}:provenance` as keyof SecretsSchema
    );
    return raw === "DESKTOP_MANAGED" ? "DESKTOP_MANAGED" : "USER_CREATED";
  }

  deleteProfileKey(profileId: string): void {
    this.store.delete(`profile:${profileId}` as keyof SecretsSchema);
    this.store.delete(`profile:${profileId}:provenance` as keyof SecretsSchema);
  }

  private getStoredApiKeyProvenance(): ApiKeyProvenance {
    const raw = this.store.get("apiKeyProvenance");
    return raw === "DESKTOP_MANAGED" ? "DESKTOP_MANAGED" : "USER_CREATED";
  }

  private getEnvironmentApiKey(): {
    value: string;
    environmentVariable: "CLOSEDLOOP_API_KEY" | "SYMPHONY_API_KEY";
  } | null {
    if (
      this.store.get(ENVIRONMENT_KEY_SUPPRESSED_KEY) ===
      ENVIRONMENT_KEY_SUPPRESSED_VALUE
    ) {
      return null;
    }
    const closedloopKey = process.env.CLOSEDLOOP_API_KEY?.trim();
    if (closedloopKey) {
      return {
        value: closedloopKey,
        environmentVariable: "CLOSEDLOOP_API_KEY",
      };
    }

    const symphonyKey = process.env.SYMPHONY_API_KEY?.trim();
    if (symphonyKey) {
      return {
        value: symphonyKey,
        environmentVariable: "SYMPHONY_API_KEY",
      };
    }

    return null;
  }
}
