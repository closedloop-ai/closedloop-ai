import type { AddressInfo } from "node:net";
import { OIDC_CONFIG } from "@repo/http-service/test-support/oidc-fixture";
import {
  fakeSts,
  STS_FIXTURE_REGION,
  STS_FIXTURE_ROLE_ARN,
  stsFixtureSigned,
} from "@repo/http-service/test-support/sts-fixture";
import { log } from "@repo/observability/log";
import {
  REALTIME_INTERNAL_STS_AUDIENCE,
  RealtimeInternalPath,
} from "@repo/realtime-contract/internal";
import type { Redis } from "@repo/redis";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseRealtimeEnv } from "../env";
import { createRealtimeInstance, type RealtimeInstance } from "../instance";
import { ORG_A, TEST_PUBLIC_KEYS_JSON } from "./edge-harness";
import { FakeBusHub } from "./fake-bus";
import { FakeRedisStore } from "./fake-redis";

const BASE_ENV = {
  REALTIME_TOKEN_PUBLIC_KEYS: TEST_PUBLIC_KEYS_JSON,
  REALTIME_INTERNAL_OIDC_ISSUER: OIDC_CONFIG.issuer,
  REALTIME_INTERNAL_OIDC_AUDIENCE: OIDC_CONFIG.audience,
  REALTIME_INTERNAL_OIDC_OWNER_ID: OIDC_CONFIG.ownerId,
  REALTIME_INTERNAL_OIDC_PROJECT_ID: OIDC_CONFIG.projectId,
  REALTIME_INTERNAL_OIDC_ENVIRONMENT: OIDC_CONFIG.environment,
  REDIS_URL: "rediss://cache.example.test:6379",
  AWS_REGION: STS_FIXTURE_REGION,
};
const STS_HOST = `sts.${STS_FIXTURE_REGION}.amazonaws.com`;

const instances: RealtimeInstance[] = [];

afterEach(async () => {
  for (const instance of instances.splice(0)) {
    instance.stopHeartbeat();
    await instance.shutdown();
    instance.io.close();
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function listening(
  source: Record<string, string>,
  redis = new FakeRedisStore().client()
): Promise<string> {
  vi.spyOn(log, "error").mockImplementation(() => undefined);
  vi.spyOn(log, "warn").mockImplementation(() => undefined);
  const hub = new FakeBusHub();
  const clients = [redis, hub.publisher(), hub.subscriber()];
  let opened = 0;
  const instance = createRealtimeInstance(parseRealtimeEnv(source), {
    instanceId: `instance-${instances.length + 1}`,
    random: () => 0.5,
    flushTelemetry: () => Promise.resolve(),
    exit: vi.fn(),
    connectRedis: () => clients[opened++] as unknown as Redis,
  });
  instances.push(instance);
  const { httpServer } = instance;
  await new Promise<void>((resolve) =>
    httpServer.listen(0, "127.0.0.1", resolve)
  );
  return `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
}

function stubStsReplay() {
  const sts = fakeSts();
  const realFetch = globalThis.fetch;
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
    new URL(String(input)).hostname === STS_HOST
      ? sts(input, init)
      : realFetch(input, init)
  );
  return sts;
}

async function revokeWithPresign(
  base: string,
  presigned?: Record<string, string>
): Promise<Response> {
  const headers =
    presigned ?? (await stsFixtureSigned(REALTIME_INTERNAL_STS_AUDIENCE));
  return fetch(`${base}${RealtimeInternalPath.Revoke}`, {
    method: "POST",
    headers,
    body: JSON.stringify({ target: { orgId: ORG_A } }),
  });
}

describe("createRealtimeInstance's /internal/* STS path (ISS-13108)", () => {
  it("judges a presign against REALTIME_INTERNAL_STS_ROLE_ARNS", async () => {
    const sts = stubStsReplay();
    const base = await listening({
      ...BASE_ENV,
      REALTIME_INTERNAL_STS_ROLE_ARNS: STS_FIXTURE_ROLE_ARN,
    });

    const response = await revokeWithPresign(base);

    expect(response.status).not.toBe(401);
    expect(sts).toHaveBeenCalledOnce();
  });

  it("refuses on a second instance a presign the first admitted, through their shared Redis (ISS-13122)", async () => {
    const sts = stubStsReplay();
    const env = {
      ...BASE_ENV,
      REALTIME_INTERNAL_STS_ROLE_ARNS: STS_FIXTURE_ROLE_ARN,
    };
    const store = new FakeRedisStore();
    const first = await listening(env, store.client());
    const second = await listening(env, store.client());
    const presigned = await stsFixtureSigned(REALTIME_INTERNAL_STS_AUDIENCE);

    const admitted = await revokeWithPresign(first, presigned);
    const replayed = await revokeWithPresign(second, presigned);

    expect(admitted.status).toBe(202);
    expect(replayed.status).toBe(401);
    expect(sts).toHaveBeenCalledTimes(2);
  });

  it("fails closed 503 on a presign STS admits while Redis is not connected (ISS-13122)", async () => {
    stubStsReplay();
    const redis = new FakeRedisStore().client();
    const base = await listening(
      { ...BASE_ENV, REALTIME_INTERNAL_STS_ROLE_ARNS: STS_FIXTURE_ROLE_ARN },
      redis
    );
    redis.status = "reconnecting";

    const response = await revokeWithPresign(base);

    expect(response.status).toBe(503);
  });

  it("answers a presign 401 without asking STS while the allow-list is unset", async () => {
    const sts = stubStsReplay();
    const base = await listening(BASE_ENV);

    const response = await revokeWithPresign(base);

    expect(response.status).toBe(401);
    expect(sts).not.toHaveBeenCalled();
  });
});
