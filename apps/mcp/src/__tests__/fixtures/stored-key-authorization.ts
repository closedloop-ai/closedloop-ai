import type { ApiKeyAuthorizationStatus } from "@repo/database/api-key-authorization";
import { ApiKeySource } from "@repo/database/generated/enums";

type StoredKey<Scopes> = {
  id: string;
  keyHash: string;
  userId: string;
  organizationId: string;
  scopes: Scopes;
  revokedAt: Date | null;
  expiresAt: Date | null;
};

/**
 * A `readApiKeyAuthorization` fake (ISS-14562) over an in-memory key store: a
 * stored key whose hash matches, unrevoked and unexpired, is authorized, with
 * its user and organization taken as active. `scopes` passes through as
 * stored, so a suite can hand `resolveLocalKeyScopes` a malformed column.
 * `status` is the real module's constant, passed in because a `vi.mock`
 * factory for that module cannot import it again.
 */
export function storedKeyAuthorization<Scopes extends string[] | null>(
  status: typeof ApiKeyAuthorizationStatus,
  keys: () => Iterable<StoredKey<Scopes>>
) {
  return (_db: unknown, keyHash: string, now: Date) => {
    for (const record of keys()) {
      if (
        record.keyHash === keyHash &&
        record.revokedAt === null &&
        (record.expiresAt === null || record.expiresAt > now)
      ) {
        return Promise.resolve({
          status: status.Authorized,
          key: {
            id: record.id,
            userId: record.userId,
            organizationId: record.organizationId,
            scopes: record.scopes,
            source: ApiKeySource.USER_CREATED,
            gatewayId: null,
            boundPublicKey: null,
            clerkUserId: `clerk_${record.userId}`,
            organizationClerkId: `clerk_${record.organizationId}`,
          },
        });
      }
    }
    return Promise.resolve({ status: status.KeyUnusable });
  };
}
