import type { Prisma } from "./generated/client";

const LAST_USED_AT_WINDOW_MS = 15 * 60 * 1000;

export function apiKeyLastUsedAtUpdate(
  apiKeyId: string,
  at: Date
): Prisma.ApiKeyUpdateManyArgs {
  const windowStart = new Date(
    at.getTime() - (at.getTime() % LAST_USED_AT_WINDOW_MS)
  );
  return {
    where: {
      id: apiKeyId,
      OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: windowStart } }],
    },
    data: { lastUsedAt: at },
  };
}
