import type { Redis } from "@repo/redis";
import type { VerifiedApiKeyContext } from "./api-key-contract.js";

type SerializedMcpAuth = {
  plaintextKey: string;
  context: VerifiedApiKeyContext;
  grantedScopes: string[];
  createdAt: number;
};

type AuthKeyCipher = {
  encrypt(plaintext: string): { ciphertext: string; kid: string };
  decrypt(ciphertext: string, kid: string): string | null;
};

type StoredMcpAuth = {
  apiKeyCiphertext: string;
  kid: string;
  context: VerifiedApiKeyContext;
  grantedScopes: string[];
  createdAt: number;
};

type AuthCacheStore = {
  get(sessionId: string): Promise<SerializedMcpAuth | null>;
  set(sessionId: string, auth: SerializedMcpAuth, ttlMs: number): Promise<void>;
  delete(sessionId: string): Promise<void>;
  touch(sessionId: string, ttlMs: number): Promise<void>;
  close?(): Promise<void>;
};

class RedisAuthCacheStore implements AuthCacheStore {
  private readonly redis: Redis;
  private readonly cipher: AuthKeyCipher;

  constructor(redis: Redis, cipher: AuthKeyCipher) {
    this.redis = redis;
    this.cipher = cipher;
  }

  async get(sessionId: string): Promise<SerializedMcpAuth | null> {
    try {
      const data = await this.redis.get(`auth:${sessionId}`);
      if (!data) {
        return null;
      }
      const stored = JSON.parse(data) as StoredMcpAuth;
      const plaintextKey = this.cipher.decrypt(
        stored.apiKeyCiphertext,
        stored.kid
      );
      if (!plaintextKey) {
        return null;
      }
      return {
        plaintextKey,
        context: stored.context,
        grantedScopes: stored.grantedScopes,
        createdAt: stored.createdAt,
      };
    } catch {
      return null;
    }
  }

  async set(
    sessionId: string,
    auth: SerializedMcpAuth,
    ttlMs: number
  ): Promise<void> {
    try {
      const { ciphertext, kid } = this.cipher.encrypt(auth.plaintextKey);
      const stored: StoredMcpAuth = {
        apiKeyCiphertext: ciphertext,
        kid,
        context: auth.context,
        grantedScopes: auth.grantedScopes,
        createdAt: auth.createdAt,
      };
      await this.redis.set(
        `auth:${sessionId}`,
        JSON.stringify(stored),
        "PX",
        ttlMs
      );
    } catch {}
  }

  async delete(sessionId: string): Promise<void> {
    try {
      await this.redis.del(`auth:${sessionId}`);
    } catch {}
  }

  async touch(sessionId: string, ttlMs: number): Promise<void> {
    try {
      await this.redis.pexpire(`auth:${sessionId}`, ttlMs);
    } catch {}
  }

  async close(): Promise<void> {
    await this.redis.quit();
  }
}

export type { AuthCacheStore, AuthKeyCipher, SerializedMcpAuth, StoredMcpAuth };
export { RedisAuthCacheStore };
