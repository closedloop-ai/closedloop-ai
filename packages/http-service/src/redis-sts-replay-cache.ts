import { withDeadline } from "./deadline";
import type { StsReplayCache } from "./internal-sts";

export type ReplayCacheRedis = {
  readonly status: string;
  set(
    key: string,
    value: string,
    millisecondsToken: "PX",
    milliseconds: number,
    nx: "NX"
  ): Promise<"OK" | null>;
};

export function createRedisStsReplayCache(
  redis: ReplayCacheRedis,
  keyPrefix: string
): StsReplayCache {
  return {
    async claim(signature, ttlMs) {
      if (redis.status !== REDIS_READY_STATUS) {
        throw new Error(`Redis is ${redis.status}`);
      }
      const answer = await withDeadline(
        redis.set(`${keyPrefix}${signature}`, "1", "PX", ttlMs, "NX"),
        STS_REPLAY_CLAIM_TIMEOUT_MS
      );
      return answer === "OK";
    },
  };
}

export const STS_REPLAY_CLAIM_TIMEOUT_MS = 1000;

const REDIS_READY_STATUS = "ready";
