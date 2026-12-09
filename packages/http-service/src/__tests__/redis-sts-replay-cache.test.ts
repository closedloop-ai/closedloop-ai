import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createRedisStsReplayCache,
  type ReplayCacheRedis,
  STS_REPLAY_CLAIM_TIMEOUT_MS,
} from "../redis-sts-replay-cache";

const SIGNATURE = "a".repeat(64);
const TTL_MS = 59_000;
const PREFIX = "svc:sts-replay:";

function fakeRedis() {
  const strings = new Map<string, { value: string; px: number }>();
  const client = (): ReplayCacheRedis & {
    status: string;
    stall?: Promise<void>;
  } => {
    const made: ReplayCacheRedis & { status: string; stall?: Promise<void> } = {
      status: "ready",
      async set(key, value, _px, milliseconds) {
        await made.stall;
        if (strings.has(key)) {
          return null;
        }
        strings.set(key, { value, px: milliseconds });
        return "OK";
      },
    };
    return made;
  };
  return { strings, client };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("createRedisStsReplayCache (ISS-13122)", () => {
  it("refuses through one client a signature another client claimed on the same Redis", async () => {
    const redis = fakeRedis();
    const first = createRedisStsReplayCache(redis.client(), PREFIX);
    const second = createRedisStsReplayCache(redis.client(), PREFIX);

    expect(await first.claim(SIGNATURE, TTL_MS)).toBe(true);
    expect(await second.claim(SIGNATURE, TTL_MS)).toBe(false);
    expect(await second.claim("b".repeat(64), TTL_MS)).toBe(true);
    expect(redis.strings.get(`${PREFIX}${SIGNATURE}`)?.px).toBe(TTL_MS);
  });

  it("keeps two prefixes apart on one Redis", async () => {
    const redis = fakeRedis();

    expect(
      await createRedisStsReplayCache(redis.client(), "one:").claim(
        SIGNATURE,
        TTL_MS
      )
    ).toBe(true);
    expect(
      await createRedisStsReplayCache(redis.client(), "two:").claim(
        SIGNATURE,
        TTL_MS
      )
    ).toBe(true);
  });

  it("rejects, sending nothing, while Redis is not connected", async () => {
    const redis = fakeRedis();
    const client = redis.client();
    client.status = "reconnecting";

    await expect(
      createRedisStsReplayCache(client, PREFIX).claim(SIGNATURE, TTL_MS)
    ).rejects.toThrow();
    expect(redis.strings.size).toBe(0);
  });

  it("rejects a claim Redis has not answered within STS_REPLAY_CLAIM_TIMEOUT_MS", async () => {
    vi.useFakeTimers();
    const client = fakeRedis().client();
    client.stall = new Promise(() => undefined);

    const claim = createRedisStsReplayCache(client, PREFIX).claim(
      SIGNATURE,
      TTL_MS
    );
    const settled = expect(claim).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(STS_REPLAY_CLAIM_TIMEOUT_MS);

    await settled;
  });
});
