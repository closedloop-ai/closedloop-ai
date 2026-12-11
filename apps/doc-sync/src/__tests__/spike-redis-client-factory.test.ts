import { log } from "@repo/observability/log";
import { createRedisClient } from "@repo/redis";
import { connectWithIamAuth, createRedisIamAuth } from "@repo/redis-iam";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  REDIS_BUS_ERROR_EVENT,
  REDIS_BUS_LIFECYCLE_EVENT,
  redisClientFactory,
} from "../spike/redis-bus";

vi.mock("@repo/redis", () => ({ createRedisClient: vi.fn() }));
vi.mock("@repo/redis-iam", () => ({
  connectWithIamAuth: vi.fn(),
  createRedisIamAuth: vi.fn(),
}));

const URL = "rediss://cache.example:6379";
const IAM = {
  cacheName: "example-stage-realtime-cache",
  userId: "example-stage-realtime-2",
  region: "us-east-1",
};

type ClientOptions = Parameters<typeof createRedisClient>[0];

function clientDouble(connect: () => Promise<void>) {
  const client = { connect: vi.fn(connect) };
  vi.mocked(createRedisClient).mockReturnValue(
    client as unknown as ReturnType<typeof createRedisClient>
  );
  return client;
}

function optionsOfLastClient(): ClientOptions {
  const [options] = vi.mocked(createRedisClient).mock.lastCall ?? [];
  if (options === undefined) {
    throw new Error("no client was created");
  }
  return options;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(createRedisClient).mockReset();
  vi.mocked(connectWithIamAuth).mockReset();
  vi.mocked(createRedisIamAuth).mockReset();
});

describe("redisClientFactory", () => {
  it("connects a plain client itself when no IAM auth is configured", () => {
    const client = clientDouble(() => Promise.resolve());

    const made = redisClientFactory({ url: URL })();

    expect(made).toBe(client);
    expect(createRedisIamAuth).not.toHaveBeenCalled();
    expect(connectWithIamAuth).not.toHaveBeenCalled();
    expect(client.connect).toHaveBeenCalledTimes(1);
    expect(optionsOfLastClient().url).toBe(URL);
  });

  it("leaves a rejected plain connect to the client's own error handler", async () => {
    clientDouble(() => Promise.reject(new Error("ECONNREFUSED")));
    const unhandled = vi.fn();
    process.once("unhandledRejection", unhandled);
    try {
      redisClientFactory({ url: URL })();
      await new Promise((resolve) => setImmediate(resolve));
    } finally {
      process.off("unhandledRejection", unhandled);
    }
    expect(unhandled).not.toHaveBeenCalled();
  });

  it("builds the IAM auth once and hands it to every client's connect, which then is not called directly", () => {
    const iamAuth = { kind: "iam-auth" };
    vi.mocked(createRedisIamAuth).mockReturnValue(
      iamAuth as unknown as ReturnType<typeof createRedisIamAuth>
    );
    const client = clientDouble(() => Promise.resolve());
    const factory = redisClientFactory({ url: URL, iam: IAM });

    const first = factory();
    factory();

    expect(createRedisIamAuth).toHaveBeenCalledTimes(1);
    expect(createRedisIamAuth).toHaveBeenCalledWith(IAM);
    expect(connectWithIamAuth).toHaveBeenCalledTimes(2);
    expect(connectWithIamAuth).toHaveBeenNthCalledWith(1, first, iamAuth);
    expect(client.connect).not.toHaveBeenCalled();
  });

  it("logs a client error as a warning carrying its code, never its message", () => {
    clientDouble(() => Promise.resolve());
    const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    redisClientFactory({ url: URL })();

    optionsOfLastClient().onError?.(
      Object.assign(new Error("redis://user:secret@host failed"), {
        code: "ECONNRESET",
      })
    );

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith("Doc sync Redis bus error", {
      event: REDIS_BUS_ERROR_EVENT,
      cause: "ECONNRESET",
    });
  });

  it("logs the client's lifecycle lines at their own level under one event", () => {
    clientDouble(() => Promise.resolve());
    const info = vi.spyOn(log, "info").mockImplementation(() => undefined);
    const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    redisClientFactory({ url: URL })();
    const logger = optionsOfLastClient().logger;

    logger?.info("connected");
    logger?.warn("reconnecting");

    expect(info).toHaveBeenCalledWith("connected", {
      event: REDIS_BUS_LIFECYCLE_EVENT,
    });
    expect(warn).toHaveBeenCalledWith("reconnecting", {
      event: REDIS_BUS_LIFECYCLE_EVENT,
    });
  });
});
