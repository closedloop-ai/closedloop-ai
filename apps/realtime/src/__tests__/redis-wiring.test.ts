import { OIDC_CONFIG } from "@repo/http-service/test-support/oidc-fixture";
import { log } from "@repo/observability/log";
import type { Redis } from "@repo/redis";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseRealtimeEnv } from "../env";
import { createRealtimeInstance } from "../instance";
import { connectRedis, type RealtimeRedisOptions } from "../redis/dependency";
import { TEST_PUBLIC_KEYS_JSON } from "./edge-harness";
import { FakeBusHub } from "./fake-bus";
import { FakeRedisStore } from "./fake-redis";

const USER_ID = "example-stage-realtime";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("connectRedis", () => {
  const URL_ONLY = "redis://127.0.0.1:1";

  it("connects at once with the URL alone when no IAM auth is configured", () => {
    vi.spyOn(log, "warn").mockImplementation(() => undefined);
    const client = connectRedis(URL_ONLY);
    try {
      expect(client.status).toBe("connecting");
      expect(client.options.username).toBeNull();
      expect(client.options.password).toBeNull();
    } finally {
      client.disconnect();
    }
  });

  it("holds the connection for the first token when IAM auth is configured, a command's included", async () => {
    const client = connectRedis(URL_ONLY, {
      iamAuth: {
        userId: USER_ID,
        mintToken: () => new Promise(() => undefined),
      },
    });
    try {
      const queued = client.zadd("rt:conn:instances", 1, "instance-1");
      queued.catch(() => undefined);
      await Promise.resolve();
      expect(client.status).toBe("wait");
      expect(client.options.username).toBe(USER_ID);
    } finally {
      client.disconnect();
    }
  });
});

describe("createRealtimeInstance", () => {
  const BASE_ENV = {
    REALTIME_TOKEN_PUBLIC_KEYS: TEST_PUBLIC_KEYS_JSON,
    REALTIME_INTERNAL_OIDC_ISSUER: OIDC_CONFIG.issuer,
    REALTIME_INTERNAL_OIDC_AUDIENCE: OIDC_CONFIG.audience,
    REALTIME_INTERNAL_OIDC_OWNER_ID: OIDC_CONFIG.ownerId,
    REALTIME_INTERNAL_OIDC_PROJECT_ID: OIDC_CONFIG.projectId,
    REALTIME_INTERNAL_OIDC_ENVIRONMENT: OIDC_CONFIG.environment,
    REDIS_URL: "rediss://cache.example.test:6379",
    AWS_REGION: "us-east-1",
  };

  async function redisOptionsOpenedFor(
    source: Record<string, string>
  ): Promise<RealtimeRedisOptions[]> {
    vi.spyOn(log, "error").mockImplementation(() => undefined);
    const hub = new FakeBusHub();
    const clients = [
      new FakeRedisStore().client(),
      hub.publisher(),
      hub.subscriber(),
    ];
    const opened: RealtimeRedisOptions[] = [];
    const instance = createRealtimeInstance(parseRealtimeEnv(source), {
      instanceId: "instance-1",
      random: () => 0.5,
      flushTelemetry: () => Promise.resolve(),
      exit: vi.fn(),
      connectRedis: (_url, options) => {
        opened.push(options ?? {});
        return clients[opened.length - 1] as unknown as Redis;
      },
    });
    instance.stopHeartbeat();
    await instance.shutdown();
    instance.io.close();
    return opened;
  }

  it("opens every Redis connection, the bus subscriber included, with one IAM signer", async () => {
    const opened = await redisOptionsOpenedFor({
      ...BASE_ENV,
      REALTIME_REDIS_IAM_CACHE_NAME: "example-stage-realtime-cache",
      REALTIME_REDIS_IAM_USER_ID: USER_ID,
    });

    expect(opened).toHaveLength(3);
    const [shared] = opened;
    expect(shared?.iamAuth?.userId).toBe(USER_ID);
    for (const options of opened) {
      expect(options.iamAuth).toBe(shared?.iamAuth);
    }
  });

  it("opens every Redis connection with the URL alone when IAM auth is not configured", async () => {
    const opened = await redisOptionsOpenedFor(BASE_ENV);

    expect(opened).toHaveLength(3);
    for (const options of opened) {
      expect(options.iamAuth).toBeUndefined();
    }
  });
});
