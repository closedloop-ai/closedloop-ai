import {
  getElectronSafeStorage,
  type SafeStorageLike,
} from "../util/electron-safe-storage.js";
import {
  createPersistentStore,
  type PersistentStore,
} from "../util/persistent-store.js";

export type { SafeStorageLike } from "../util/electron-safe-storage.js";

export type DesktopSessionRecord = {
  refreshToken: string;
  refreshTokenExpiresAt: string;
  userId: string;
  organizationId: string;
  gatewayId: string;
};

type DesktopSessionStoreSchema = {
  encryptedSession?: string;
};

export type DesktopSessionStoreOptions = {
  cwd?: string;
  name?: string;
  safeStorage?: SafeStorageLike;
};

const REQUIRED_STRING_FIELDS: readonly (keyof DesktopSessionRecord)[] = [
  "refreshToken",
  "refreshTokenExpiresAt",
  "userId",
  "organizationId",
  "gatewayId",
];

export class DesktopSessionStore {
  private readonly store: PersistentStore<DesktopSessionStoreSchema>;
  private readonly safe: SafeStorageLike;

  constructor(options?: DesktopSessionStoreOptions) {
    this.safe = getElectronSafeStorage(
      options?.safeStorage,
      "DesktopSessionStore"
    );
    this.store = createPersistentStore<DesktopSessionStoreSchema>({
      name: options?.name ?? "desktop-session",
      cwd: options?.cwd,
    });
  }

  setSession(record: DesktopSessionRecord): void {
    if (!this.safe.isEncryptionAvailable()) {
      throw new Error("safeStorage is not available on this system");
    }
    const encrypted = this.safe
      .encryptString(JSON.stringify(record))
      .toString("base64");
    this.store.set("encryptedSession", encrypted);
  }

  getSession(): DesktopSessionRecord | null {
    const encrypted = this.store.get("encryptedSession");
    if (!encrypted) {
      return null;
    }
    if (!this.safe.isEncryptionAvailable()) {
      return null;
    }
    let decrypted: string;
    try {
      decrypted = this.safe.decryptString(Buffer.from(encrypted, "base64"));
    } catch {
      return null;
    }
    return parseSessionRecord(decrypted);
  }

  clear(): void {
    this.store.delete("encryptedSession");
  }

  hasSession(): boolean {
    return Boolean(this.store.get("encryptedSession"));
  }
}

function parseSessionRecord(serialized: string): DesktopSessionRecord | null {
  const trimmed = serialized.trim();
  if (trimmed.length === 0) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object") {
    return null;
  }
  const record = parsed as Record<string, unknown>;
  for (const field of REQUIRED_STRING_FIELDS) {
    if (typeof record[field] !== "string" || record[field] === "") {
      return null;
    }
  }
  return {
    refreshToken: record.refreshToken as string,
    refreshTokenExpiresAt: record.refreshTokenExpiresAt as string,
    userId: record.userId as string,
    organizationId: record.organizationId as string,
    gatewayId: record.gatewayId as string,
  };
}
