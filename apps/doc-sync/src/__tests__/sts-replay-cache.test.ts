import { describe, expect, it } from "vitest";
import { createInMemoryStsReplayCache } from "../http/sts-replay-cache";

const TTL_MS = 60_000;

describe("createInMemoryStsReplayCache (ISS-13122)", () => {
  it("refuses a second claim on a signature it holds, and holds each signature apart", async () => {
    const cache = createInMemoryStsReplayCache(() => 0);

    expect(await cache.claim("a", TTL_MS)).toBe(true);
    expect(await cache.claim("a", TTL_MS)).toBe(false);
    expect(await cache.claim("b", TTL_MS)).toBe(true);
  });

  it("holds a signature until its TTL ends, then drops it on the next claim", async () => {
    let now = 0;
    const cache = createInMemoryStsReplayCache(() => now);
    await cache.claim("a", TTL_MS);
    await cache.claim("b", TTL_MS / 2);

    now = TTL_MS - 1;
    expect(await cache.claim("a", TTL_MS)).toBe(false);
    expect(cache.size()).toBe(1);

    now = TTL_MS;
    expect(await cache.claim("c", TTL_MS)).toBe(true);
    expect(cache.size()).toBe(1);
  });
});
