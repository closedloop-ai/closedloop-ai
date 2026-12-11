import { OIDC_CONFIG } from "@repo/http-service/test-support/oidc-fixture";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_DOC_SYNC_SHUTDOWN_DEADLINE_MS } from "../env";
import type * as HealthProbeModule from "../http/health-probe";
import { createDocSyncServer } from "../server";
import { PUBLIC_KEYS } from "../test-support/test-tokens";
import { memoryStorage } from "./support/memory-storage";

const probe = vi.hoisted(() => {
  const order: string[] = [];
  const stop = vi.fn(() => {
    order.push("stop probe");
  });
  return { order, stop, start: vi.fn(() => stop) };
});

vi.mock("../http/health-probe", async (importOriginal) => ({
  ...(await importOriginal<typeof HealthProbeModule>()),
  startHealthProbe: probe.start,
}));

describe("createDocSyncServer database health probe", () => {
  it("pings the storage in the background and stops before the storage closes at shutdown", async () => {
    const { storage } = memoryStorage();
    const close = vi.fn(() => {
      probe.order.push("close storage");
      return Promise.resolve();
    });
    const { shutdown } = createDocSyncServer(
      {
        port: 0,
        shutdownDeadlineMs: DEFAULT_DOC_SYNC_SHUTDOWN_DEADLINE_MS,
        tokenPublicKeys: PUBLIC_KEYS,
        allowedOrigins: [],
        internalOidc: OIDC_CONFIG,
      },
      { ...storage, close },
      { flushLogs: () => Promise.resolve() }
    );

    expect(probe.start).toHaveBeenCalledWith({ ping: storage.ping });
    expect(probe.stop).not.toHaveBeenCalled();

    await shutdown();

    expect(probe.stop).toHaveBeenCalledTimes(1);
    expect(probe.order).toEqual(["stop probe", "close storage"]);
  });
});
