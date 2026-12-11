import type { StsReplayCache } from "@repo/http-service/internal-sts";

export type InMemoryStsReplayCache = StsReplayCache & {
  size(): number;
};

export function createInMemoryStsReplayCache(
  now: () => number = Date.now
): InMemoryStsReplayCache {
  const expiresAt = new Map<string, number>();
  return {
    claim(signature, ttlMs) {
      const at = now();
      for (const [held, expiry] of expiresAt) {
        if (expiry <= at) {
          expiresAt.delete(held);
        }
      }
      if (expiresAt.has(signature)) {
        return Promise.resolve(false);
      }
      expiresAt.set(signature, at + ttlMs);
      return Promise.resolve(true);
    },
    size: () => expiresAt.size,
  };
}
