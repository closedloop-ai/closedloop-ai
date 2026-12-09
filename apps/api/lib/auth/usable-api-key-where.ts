import { API_KEY_SCOPES, type ApiKeyScope } from "@repo/api/src/types/api-key";

export function usableApiKeyWhere(now: Date = new Date()): UsableApiKeyWhere {
  return {
    revokedAt: null,
    OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    scopes: { hasSome: [...API_KEY_SCOPES] },
  };
}

export type UsableApiKeyWhere = {
  revokedAt: null;
  OR: [{ expiresAt: null }, { expiresAt: { gt: Date } }];
  scopes: { hasSome: ApiKeyScope[] };
};
