import { OIDC_CONFIG } from "@repo/http-service/test-support/oidc-fixture";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_DOC_SYNC_SHUTDOWN_DEADLINE_MS } from "../env";
import { createDocSyncServer } from "../server";
import { redisClientFactory } from "../spike/redis-bus";
import { DocSyncSpikeArm } from "../spike/spike-env";
import { PUBLIC_KEYS } from "../test-support/test-tokens";
import { FakeRedisBus } from "./support/fake-redis-bus";
import { memoryStorage } from "./support/memory-storage";

vi.mock("../spike/redis-bus", async (importOriginal) => {
  const actual: typeof import("../spike/redis-bus") = await importOriginal();
  return { ...actual, redisClientFactory: vi.fn() };
});

const BUS_CONFIG = {
  arm: DocSyncSpikeArm.OptionA,
  redisBus: { url: "redis://bus.test:6379" },
} as const;

const running: ReturnType<typeof createDocSyncServer>[] = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map(({ shutdown }) => shutdown()));
  vi.mocked(redisClientFactory).mockReset();
});

async function serverFor(
  spike: Parameters<typeof createDocSyncServer>[0]["spike"]
) {
  const started = createDocSyncServer(
    {
      port: 0,
      shutdownDeadlineMs: DEFAULT_DOC_SYNC_SHUTDOWN_DEADLINE_MS,
      tokenPublicKeys: PUBLIC_KEYS,
      allowedOrigins: [],
      internalOidc: OIDC_CONFIG,
      spike,
    },
    memoryStorage().storage,
    { flushLogs: () => Promise.resolve() }
  );
  running.push(started);
  await started.server.listen();
  return started;
}

describe("createDocSyncServer bus clients", () => {
  it("opens arm A's bus clients from the Redis factory when none is injected", async () => {
    const bus = new FakeRedisBus();
    const makeClient = vi.fn(() => bus.client());
    vi.mocked(redisClientFactory).mockReturnValue(makeClient);

    await serverFor(BUS_CONFIG);

    expect(redisClientFactory).toHaveBeenCalledWith(BUS_CONFIG.redisBus);
    expect(makeClient).toHaveBeenCalled();
  });

  it("builds no Redis factory on an arm without the bus", async () => {
    await serverFor({ arm: DocSyncSpikeArm.Off });

    expect(redisClientFactory).not.toHaveBeenCalled();
  });
});
