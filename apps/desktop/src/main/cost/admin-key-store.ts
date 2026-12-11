import {
  getElectronSafeStorage,
  type SafeStorageLike,
} from "../util/electron-safe-storage.js";
import {
  createPersistentStore,
  type PersistentStore,
} from "../util/persistent-store.js";

export type { SafeStorageLike } from "../util/electron-safe-storage.js";

export type AdminKeyVendor = "anthropic" | "openai";

const ADMIN_SECRETS_STORE_NAME = "desktop-admin-secrets";

type AdminSecretsSchema = {
  [key: string]: string | undefined;
};

export type AdminKeyStatus = {
  vendor: AdminKeyVendor;
  hasKey: boolean;
};

export type AdminKeyStoreOptions = {
  vendor: AdminKeyVendor;
  cwd?: string;
  name?: string;
  safeStorage?: SafeStorageLike;
};

export class AdminKeyStore {
  private readonly vendor: AdminKeyVendor;
  private readonly store: PersistentStore<AdminSecretsSchema>;
  private readonly safeStorage: SafeStorageLike;
  private readonly storageKey: string;

  constructor(options: AdminKeyStoreOptions) {
    this.vendor = options.vendor;
    this.store = createPersistentStore<AdminSecretsSchema>({
      name: options.name ?? ADMIN_SECRETS_STORE_NAME,
      cwd: options.cwd,
    });
    this.safeStorage = getElectronSafeStorage(
      options.safeStorage,
      `AdminKeyStore(${options.vendor})`
    );
    this.storageKey = `encryptedAdminKey:${options.vendor}`;
  }

  getKey(): string | null {
    const encrypted = this.store.get(this.storageKey);
    if (!encrypted) {
      return null;
    }
    if (!this.safeStorage.isEncryptionAvailable()) {
      return null;
    }
    try {
      return this.safeStorage.decryptString(Buffer.from(encrypted, "base64"));
    } catch {
      return null;
    }
  }

  getStatus(): AdminKeyStatus {
    return { vendor: this.vendor, hasKey: this.getKey() !== null };
  }

  setKey(key: string): void {
    const trimmed = key.trim();
    if (trimmed.length === 0) {
      throw new Error("Admin API key must not be empty");
    }
    if (/[^\x21-\x7E]/.test(trimmed)) {
      throw new Error("Admin API key contains invalid characters");
    }
    if (!this.safeStorage.isEncryptionAvailable()) {
      throw new Error("safeStorage is not available on this system");
    }
    const encrypted = this.safeStorage.encryptString(trimmed);
    this.store.set(this.storageKey, encrypted.toString("base64"));
  }

  clearKey(): void {
    this.store.delete(this.storageKey);
  }
}

export function createAnthropicAdminKeyStore(
  options?: Omit<AdminKeyStoreOptions, "vendor">
): AdminKeyStore {
  return new AdminKeyStore({ ...options, vendor: "anthropic" });
}

export function createOpenAiAdminKeyStore(
  options?: Omit<AdminKeyStoreOptions, "vendor">
): AdminKeyStore {
  return new AdminKeyStore({ ...options, vendor: "openai" });
}
