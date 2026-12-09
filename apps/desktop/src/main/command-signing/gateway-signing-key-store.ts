import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
} from "node:crypto";
import {
  getElectronSafeStorage,
  type SafeStorageLike,
} from "../util/electron-safe-storage.js";
import {
  createPersistentStore,
  type PersistentStore,
} from "../util/persistent-store.js";

type GatewaySigningKeysSchema = {
  encryptedPrivateKeysByGatewayId: Record<string, string>;
};

export type GatewaySigningKeyUnavailableReason =
  | "gateway_id_missing"
  | "key_missing"
  | "safe_storage_unavailable"
  | "decrypt_failed"
  | "key_import_failed"
  | "key_generation_failed";

export type GatewaySigningKeyMaterial = {
  gatewayId: string;
  privateKeyPkcs8Pem: string;
  publicKeySpkiPem: string;
};

export type GatewaySigningKeyResult =
  | { ok: true; keyPair: GatewaySigningKeyMaterial }
  | { ok: false; reason: GatewaySigningKeyUnavailableReason };

const REGENERABLE_REASON_MAP: Record<
  GatewaySigningKeyUnavailableReason,
  boolean
> = {
  key_missing: true,
  decrypt_failed: true,
  key_import_failed: true,
  safe_storage_unavailable: false,
  gateway_id_missing: false,
  key_generation_failed: false,
};
const REGENERABLE_REASONS: ReadonlySet<GatewaySigningKeyUnavailableReason> =
  new Set(
    (
      Object.entries(REGENERABLE_REASON_MAP) as [
        GatewaySigningKeyUnavailableReason,
        boolean,
      ][]
    )
      .filter(([, v]) => v)
      .map(([k]) => k)
  );

export type GatewaySigningKeyStoreOptions = {
  cwd?: string;
  name?: string;
  safeStorage?: SafeStorageLike;
};

export class GatewaySigningKeyStore {
  private readonly store: PersistentStore<GatewaySigningKeysSchema>;
  private readonly safeStorage: SafeStorageLike;

  constructor(options?: GatewaySigningKeyStoreOptions) {
    this.safeStorage = getElectronSafeStorage(
      options?.safeStorage,
      "GatewaySigningKeyStore"
    );
    this.store = createPersistentStore<GatewaySigningKeysSchema>({
      name: options?.name ?? "desktop-gateway-signing-keys",
      cwd: options?.cwd,
      defaults: {
        encryptedPrivateKeysByGatewayId: {},
      },
    });
  }

  getOrCreate(gatewayId: string): GatewaySigningKeyResult {
    const existing = this.load(gatewayId);
    if (existing.ok || !REGENERABLE_REASONS.has(existing.reason)) {
      return existing;
    }
    if (existing.reason !== "key_missing") {
      this.delete(gatewayId);
    }
    return this.create(gatewayId);
  }

  load(gatewayId: string): GatewaySigningKeyResult {
    const normalizedGatewayId = gatewayId.trim();
    if (!normalizedGatewayId) {
      return { ok: false, reason: "gateway_id_missing" };
    }

    const encrypted = this.getEncryptedMap()[normalizedGatewayId];
    if (!encrypted) {
      return { ok: false, reason: "key_missing" };
    }
    if (!this.safeStorage.isEncryptionAvailable()) {
      return { ok: false, reason: "safe_storage_unavailable" };
    }

    let privateKeyPkcs8Pem: string;
    try {
      privateKeyPkcs8Pem = this.safeStorage.decryptString(
        Buffer.from(encrypted, "base64")
      );
    } catch {
      return { ok: false, reason: "decrypt_failed" };
    }

    return this.materialFromPrivateKey(normalizedGatewayId, privateKeyPkcs8Pem);
  }

  delete(gatewayId: string): void {
    const normalizedGatewayId = gatewayId.trim();
    if (!normalizedGatewayId) {
      return;
    }
    const map = this.getEncryptedMap();
    delete map[normalizedGatewayId];
    this.setEncryptedMap(map);
  }

  private create(gatewayId: string): GatewaySigningKeyResult {
    const normalizedGatewayId = gatewayId.trim();
    if (!normalizedGatewayId) {
      return { ok: false, reason: "gateway_id_missing" };
    }
    if (!this.safeStorage.isEncryptionAvailable()) {
      return { ok: false, reason: "safe_storage_unavailable" };
    }

    try {
      const { privateKey, publicKey } = generateKeyPairSync("ed25519");
      const privateKeyPkcs8Pem = privateKey
        .export({
          format: "pem",
          type: "pkcs8",
        })
        .toString();
      const publicKeySpkiPem = publicKey
        .export({
          format: "pem",
          type: "spki",
        })
        .toString();
      const encrypted = this.safeStorage
        .encryptString(privateKeyPkcs8Pem)
        .toString("base64");
      const map = this.getEncryptedMap();
      map[normalizedGatewayId] = encrypted;
      this.setEncryptedMap(map);
      return {
        ok: true,
        keyPair: {
          gatewayId: normalizedGatewayId,
          privateKeyPkcs8Pem,
          publicKeySpkiPem,
        },
      };
    } catch {
      return { ok: false, reason: "key_generation_failed" };
    }
  }

  private materialFromPrivateKey(
    gatewayId: string,
    privateKeyPkcs8Pem: string
  ): GatewaySigningKeyResult {
    try {
      const privateKey = createPrivateKey({
        key: privateKeyPkcs8Pem,
        format: "pem",
        type: "pkcs8",
      });
      const publicKeySpkiPem = createPublicKey(privateKey)
        .export({
          format: "pem",
          type: "spki",
        })
        .toString();
      return {
        ok: true,
        keyPair: {
          gatewayId,
          privateKeyPkcs8Pem,
          publicKeySpkiPem,
        },
      };
    } catch {
      return { ok: false, reason: "key_import_failed" };
    }
  }

  private getEncryptedMap(): Record<string, string> {
    const raw = this.store.get("encryptedPrivateKeysByGatewayId");
    return raw && typeof raw === "object" ? { ...raw } : {};
  }

  private setEncryptedMap(map: Record<string, string>): void {
    this.store.set("encryptedPrivateKeysByGatewayId", map);
  }
}
