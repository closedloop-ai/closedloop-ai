import type { StsReplayCache } from "@repo/http-service/internal-sts";
import {
  createRedisStsReplayCache,
  type ReplayCacheRedis,
} from "@repo/http-service/redis-sts-replay-cache";

export function createRealtimeStsReplayCache(
  redis: ReplayCacheRedis
): StsReplayCache {
  return createRedisStsReplayCache(redis, STS_REPLAY_KEY_PREFIX);
}

export function stsReplayKey(signature: string): string {
  return `${STS_REPLAY_KEY_PREFIX}${signature}`;
}

const STS_REPLAY_KEY_PREFIX = "rt:sts-replay:";
