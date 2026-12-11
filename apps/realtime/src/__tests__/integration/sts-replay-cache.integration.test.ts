import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { log } from "@repo/observability/log";
import type { Redis } from "@repo/redis";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectRedis } from "../../redis/dependency";
import {
  createRealtimeStsReplayCache,
  stsReplayKey,
} from "../../redis/sts-replay-cache";
import { FakeRedisStore } from "../fake-redis";
import { integrationRedisUrl } from "./integration-env";

const TTL_MS = 59_000;
const clients: Redis[] = [];

async function instanceRedis(redisUrl: string): Promise<Redis> {
  const client = connectRedis(redisUrl);
  clients.push(client);
  if (client.status !== "ready") {
    await once(client, "ready");
  }
  return client;
}

beforeEach(() => {
  vi.spyOn(log, "info").mockImplementation(() => undefined);
  vi.spyOn(log, "warn").mockImplementation(() => undefined);
});

afterEach(async () => {
  for (const client of clients.splice(0)) {
    await client.quit().catch(() => undefined);
  }
  vi.restoreAllMocks();
});

describe.skipIf(!integrationRedisUrl)(
  "createRealtimeStsReplayCache with a real Redis (ISS-13122)",
  () => {
    const redisUrl = integrationRedisUrl ?? "";

    it("refuses on a second connection a signature the first claimed, expiring it with the presign, and the unit suite's fake agrees", async () => {
      const signature = randomUUID();
      const first = await instanceRedis(redisUrl);
      const second = await instanceRedis(redisUrl);
      const store = new FakeRedisStore();

      const claims = [
        await createRealtimeStsReplayCache(first).claim(signature, TTL_MS),
        await createRealtimeStsReplayCache(second).claim(signature, TTL_MS),
      ];
      const fakeClaims = [
        await createRealtimeStsReplayCache(store.client()).claim(
          signature,
          TTL_MS
        ),
        await createRealtimeStsReplayCache(store.client()).claim(
          signature,
          TTL_MS
        ),
      ];
      const pttl = await first.pttl(stsReplayKey(signature));

      expect(claims).toEqual([true, false]);
      expect(fakeClaims).toEqual(claims);
      expect(pttl).toBeGreaterThan(0);
      expect(pttl).toBeLessThanOrEqual(TTL_MS);
      await first.del(stsReplayKey(signature));
    });
  }
);
