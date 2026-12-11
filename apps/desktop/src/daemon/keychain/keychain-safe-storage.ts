import { randomBytes } from "node:crypto";
import path from "node:path";
import type { SafeStorageLike } from "../../main/util/electron-safe-storage.js";
import {
  ENVELOPE_KEY_BYTES,
  ENVELOPE_VERSION,
  openWithKey,
  SEALED_ENVELOPE_OVERHEAD,
  sealWithKey,
} from "../../main/util/keyed-cipher-envelope.js";
import {
  DAEMON_STORE_KEY_ITEM,
  type KeychainBackend,
  type KeychainItem,
} from "./keychain-backend.js";
import {
  KeychainUnavailableError,
  KeychainUnavailableReason,
} from "./keychain-errors.js";
import {
  KEYCHAIN_KEY_LOCK_FILE_NAME,
  type KeychainKeyLockOptions,
  withKeychainKeyLock,
} from "./keychain-key-lock.js";
import { linuxSecretToolBackend } from "./linux-secret-tool-backend.js";
import { macosKeychainBackend } from "./macos-keychain-backend.js";

export class KeychainSafeStorage implements SafeStorageLike {
  private readonly backend: KeychainBackend;
  private readonly item: KeychainItem;
  private readonly keyLock: KeychainKeyLock | undefined;
  private key: Buffer | null = null;
  private forgottenKey: Buffer | null = null;

  constructor(
    backend: KeychainBackend,
    item: KeychainItem,
    keyLock?: KeychainKeyLock
  ) {
    this.backend = backend;
    this.item = item;
    this.keyLock = keyLock;
  }

  assertAvailable(): void {
    this.loadExistingKey();
  }

  isEncryptionAvailable(): boolean {
    try {
      this.loadExistingKey();
      return true;
    } catch (error) {
      if (error instanceof KeychainUnavailableError) {
        return false;
      }
      throw error;
    }
  }

  encryptString(plainText: string): Buffer {
    return sealWithKey(this.loadOrCreateKey(), Buffer.from(plainText, "utf8"));
  }

  decryptString(encrypted: Buffer): string {
    const key = this.loadExistingKey();
    if (key === null) {
      throw new Error("No daemon store key in the keychain to decrypt with");
    }
    if (
      encrypted.length < SEALED_ENVELOPE_OVERHEAD ||
      encrypted[0] !== ENVELOPE_VERSION
    ) {
      throw new Error("Unrecognized daemon ciphertext");
    }
    return openWithKey(key, encrypted).toString("utf8");
  }

  destroyKey(): void {
    this.key = null;
    this.forgottenKey = null;
    this.backend.delete(this.item);
  }

  forgetKey(): void {
    this.forgottenKey = this.key ?? this.forgottenKey;
    this.key = null;
  }

  private loadExistingKey(): Buffer | null {
    if (this.key !== null) {
      return this.key;
    }
    let stored: string | null;
    try {
      stored = this.backend.read(this.item);
    } catch (error) {
      if (
        error instanceof KeychainUnavailableError &&
        this.forgottenKey !== null
      ) {
        return this.forgottenKey;
      }
      throw error;
    }
    this.forgottenKey = null;
    if (stored === null) {
      return null;
    }
    this.key = parseStoredKey(stored);
    return this.key;
  }

  private loadOrCreateKey(): Buffer {
    const existing = this.loadExistingKey();
    if (existing !== null) {
      return existing;
    }
    const keyLock = this.keyLock;
    if (keyLock === undefined) {
      return this.createKey();
    }
    return withKeychainKeyLock(
      keyLock.path,
      () => this.loadExistingKey() ?? this.createKey(),
      keyLock.options
    );
  }

  private createKey(): Buffer {
    this.backend.write(
      this.item,
      randomBytes(ENVELOPE_KEY_BYTES).toString("base64")
    );
    const persisted = this.loadExistingKey();
    if (persisted === null) {
      throw new KeychainUnavailableError(
        KeychainUnavailableReason.WriteNotPersisted
      );
    }
    return persisted;
  }
}

export function createDaemonKeychainSafeStorage(
  platform: NodeJS.Platform = process.platform,
  dataDir?: string
): KeychainSafeStorage {
  return new KeychainSafeStorage(
    keychainBackendFor(platform),
    DAEMON_STORE_KEY_ITEM,
    dataDir === undefined
      ? undefined
      : { path: path.join(dataDir, KEYCHAIN_KEY_LOCK_FILE_NAME) }
  );
}

export type KeychainKeyLock = {
  path: string;
  options?: KeychainKeyLockOptions;
};

function keychainBackendFor(platform: NodeJS.Platform): KeychainBackend {
  if (platform === "darwin") {
    return macosKeychainBackend;
  }
  if (platform === "linux") {
    return linuxSecretToolBackend;
  }
  throw new KeychainUnavailableError(
    KeychainUnavailableReason.UnsupportedPlatform,
    platform
  );
}

function parseStoredKey(stored: string): Buffer {
  const key = Buffer.from(stored, "base64");
  if (key.length !== ENVELOPE_KEY_BYTES) {
    throw new KeychainUnavailableError(KeychainUnavailableReason.MalformedKey);
  }
  return key;
}
