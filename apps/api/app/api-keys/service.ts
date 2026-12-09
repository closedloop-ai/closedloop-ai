import { randomBytes } from "node:crypto";
import type {
  ApiKey,
  ApiKeyScope,
  CreateApiKeyInput,
  CreateApiKeyResponse,
  VerifiedApiKeyContext,
} from "@repo/api/src/types/api-key";
import {
  API_KEY_SCOPES_UNRESOLVABLE_EVENT,
  ApiKeyScopeResolutionStatus,
  resolveApiKeyScopes,
  sanitizeApiKeyScopes,
} from "@repo/api/src/utils/api-key-scope-resolution";
import { ApiKeySource, withDb } from "@repo/database";
import {
  ApiKeyAuthorizationStatus,
  readApiKeyAuthorization,
} from "@repo/database/api-key-authorization";
import { apiKeyLastUsedAtUpdate } from "@repo/database/api-key-last-used-at";
import { log } from "@repo/observability/log";
import type { VerifiedApiKeyContextWithMetadata } from "@/lib/auth/api-key-context";
import {
  type ApiKeyVerificationOutcome,
  ApiKeyVerificationStatus,
} from "@/lib/auth/api-key-verification";
import { hashToken } from "@/lib/auth/token-hash";
import { getPrismaErrorCode } from "@/lib/db-utils";
import { isUuid } from "@/lib/is-uuid";
import {
  ApiKeyVisibility,
  apiKeyVisibilityForOrgRole,
} from "./api-key-visibility";

const FULL_ACCESS_SCOPES = [
  "read",
  "write",
  "delete",
] as const satisfies readonly ApiKeyScope[];

export class DesktopManagedKeyRotationConflictError extends Error {
  constructor() {
    super("Concurrent desktop-managed key rotation conflict");
    this.name = "DesktopManagedKeyRotationConflictError";
  }
}

type StoredApiKeyRecord = {
  id: string;
  organizationId: string;
  userId: string;
  name: string;
  keyPrefix: string;
  expiresAt: Date | null;
  scopes: string[];
  lastUsedAt: Date | null;
  createdAt: Date;
  revokedAt: Date | null;
};

type RotateDesktopManagedKeyInput = {
  organizationId: string;
  userId: string;
  gatewayId: string;
  boundPublicKey?: string | null;
  name?: string;
};

type VerifyApiKeyOptions = {
  updateLastUsedAt?: boolean;
};

function createPlaintextKey(): string {
  return `sk_live_${randomBytes(32).toString("hex")}`;
}

function defaultDesktopManagedKeyName(gatewayId: string): string {
  return `Desktop ${gatewayId}`;
}

function updateLastUsedAt(apiKeyId: string, lastUsedAt: Date): Promise<void> {
  return withDb((db) =>
    db.apiKey.updateMany(apiKeyLastUsedAtUpdate(apiKeyId, lastUsedAt))
  )
    .then(() => undefined)
    .catch((error: unknown) => {
      log.error("Failed to update API key lastUsedAt", {
        apiKeyId,
        error: error instanceof Error ? error.message : String(error),
      });
    });
}

function toApiKey(record: StoredApiKeyRecord): ApiKey {
  const scopes = sanitizeApiKeyScopes(record.scopes);
  return {
    id: record.id,
    organizationId: record.organizationId,
    userId: record.userId,
    name: record.name,
    keyPrefix: record.keyPrefix,
    expiresAt: record.expiresAt,
    scopes,
    lastUsedAt: record.lastUsedAt,
    createdAt: record.createdAt,
    revokedAt: record.revokedAt,
  };
}

export const apiKeysService = {
  async generate(
    organizationId: string,
    userId: string,
    input: CreateApiKeyInput
  ): Promise<CreateApiKeyResponse> {
    const plaintextKey = createPlaintextKey();
    const hash = hashToken(plaintextKey);

    const record = await withDb((db) =>
      db.apiKey.create({
        data: {
          organizationId,
          userId,
          name: input.name,
          scopes: [...FULL_ACCESS_SCOPES],
          keyHash: hash,
          keyPrefix: "sk_live_",
          expiresAt: input.expiresAt ?? null,
          source: ApiKeySource.USER_CREATED,
          gatewayId: null,
          boundPublicKey: null,
        },
      })
    );

    return {
      ...toApiKey(record),
      plaintext: plaintextKey,
    };
  },

  async rotateDesktopManagedKey(
    input: RotateDesktopManagedKeyInput
  ): Promise<CreateApiKeyResponse> {
    const plaintextKey = createPlaintextKey();
    const hash = hashToken(plaintextKey);
    const now = new Date();

    try {
      const record = await withDb.tx(async (tx) => {
        await tx.apiKey.updateMany({
          where: {
            organizationId: input.organizationId,
            userId: input.userId,
            source: ApiKeySource.DESKTOP_MANAGED,
            gatewayId: input.gatewayId,
            revokedAt: null,
          },
          data: { revokedAt: now },
        });

        return tx.apiKey.create({
          data: {
            organizationId: input.organizationId,
            userId: input.userId,
            name: input.name ?? defaultDesktopManagedKeyName(input.gatewayId),
            scopes: [...FULL_ACCESS_SCOPES],
            keyHash: hash,
            keyPrefix: "sk_live_",
            expiresAt: null,
            source: ApiKeySource.DESKTOP_MANAGED,
            gatewayId: input.gatewayId,
            boundPublicKey: input.boundPublicKey ?? null,
          },
        });
      });
      return {
        ...toApiKey(record),
        plaintext: plaintextKey,
      };
    } catch (error) {
      if (getPrismaErrorCode(error) === "P2002") {
        throw new DesktopManagedKeyRotationConflictError();
      }
      throw error;
    }
  },

  list(
    organizationId: string,
    userId: string,
    orgRole?: string
  ): Promise<ApiKey[]> {
    return withDb(async (db) => {
      const records = await db.apiKey.findMany({
        where:
          apiKeyVisibilityForOrgRole(orgRole) === ApiKeyVisibility.Organization
            ? { organizationId }
            : { organizationId, userId },
        orderBy: { createdAt: "desc" },
        select: STORED_API_KEY_SELECT,
      });
      return records.map(toApiKey);
    });
  },

  revoke(
    id: string,
    organizationId: string,
    userId: string,
    orgRole?: string
  ): Promise<boolean> {
    if (!isUuid(id)) {
      return Promise.resolve(false);
    }

    return withDb(async (db) => {
      const where =
        apiKeyVisibilityForOrgRole(orgRole) === ApiKeyVisibility.Organization
          ? { id, organizationId, revokedAt: null }
          : { id, organizationId, userId, revokedAt: null };

      const result = await db.apiKey.updateMany({
        where,
        data: {
          revokedAt: new Date(),
        },
      });
      return result.count > 0;
    });
  },

  async revokeAllForUser(
    organizationId: string,
    userId: string
  ): Promise<number> {
    const { count } = await withDb((db) =>
      db.apiKey.updateMany({
        where: { organizationId, userId, revokedAt: null },
        data: { revokedAt: new Date() },
      })
    );
    return count;
  },

  async verifyKeyWithMetadata(
    plaintextKey: string,
    options: VerifyApiKeyOptions = {}
  ): Promise<VerifiedApiKeyContextWithMetadata | null> {
    const outcome = await apiKeysService.verifyKeyOutcome(
      plaintextKey,
      options
    );
    return outcome.status === ApiKeyVerificationStatus.Ok
      ? outcome.context
      : null;
  },

  async verifyKeyOutcome(
    plaintextKey: string,
    options: VerifyApiKeyOptions = {}
  ): Promise<ApiKeyVerificationOutcome> {
    const now = new Date();
    const authorization = await withDb((db) =>
      readApiKeyAuthorization(db, hashToken(plaintextKey), now)
    );
    if (authorization.status === ApiKeyAuthorizationStatus.KeyUnusable) {
      return { status: ApiKeyVerificationStatus.Invalid };
    }
    if (authorization.status !== ApiKeyAuthorizationStatus.Authorized) {
      return { status: authorization.status };
    }
    const record = authorization.key;

    const resolution = resolveApiKeyScopes(record.scopes);
    if (resolution.status === ApiKeyScopeResolutionStatus.Unresolvable) {
      log.error(API_KEY_SCOPES_UNRESOLVABLE_EVENT, {
        surface: "api_key_verification",
        reason: resolution.reason,
        rawScopeCount: resolution.rawScopeCount,
        apiKeyId: record.id,
        userId: record.userId,
        organizationId: record.organizationId,
      });
      return { status: ApiKeyVerificationStatus.UnresolvableScopes };
    }

    if (options.updateLastUsedAt !== false) {
      await updateLastUsedAt(record.id, now);
    }

    const scopes = resolution.scopes;
    if (scopes.length === 1 && scopes[0] === "read") {
      log.warn("legacy_read_only_api_key_used", {
        apiKeyId: record.id,
        userId: record.userId,
        organizationId: record.organizationId,
      });
    }
    return {
      status: ApiKeyVerificationStatus.Ok,
      context: {
        apiKeyId: record.id,
        userId: record.userId,
        organizationId: record.organizationId,
        scopes,
        source: record.source,
        gatewayId: record.gatewayId,
        boundPublicKey: record.boundPublicKey,
        clerkUserId: record.clerkUserId,
        organizationClerkId: record.organizationClerkId,
      },
    };
  },

  async verifyKey(plaintextKey: string): Promise<VerifiedApiKeyContext | null> {
    const context = await apiKeysService.verifyKeyWithMetadata(plaintextKey);
    if (!context) {
      return null;
    }

    return {
      userId: context.userId,
      organizationId: context.organizationId,
      scopes: context.scopes,
    };
  },

  touchLastUsedAt(apiKeyId: string): Promise<void> {
    return updateLastUsedAt(apiKeyId, new Date());
  },
};

const STORED_API_KEY_SELECT = {
  id: true,
  organizationId: true,
  userId: true,
  name: true,
  keyPrefix: true,
  expiresAt: true,
  scopes: true,
  lastUsedAt: true,
  createdAt: true,
  revokedAt: true,
} as const satisfies Record<keyof StoredApiKeyRecord, true>;
