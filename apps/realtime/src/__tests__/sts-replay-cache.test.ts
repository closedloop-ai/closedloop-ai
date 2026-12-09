import { describe, expect, it } from "vitest";
import {
  createRealtimeStsReplayCache,
  stsReplayKey,
} from "../redis/sts-replay-cache";
import { FakeRedisStore } from "./fake-redis";

const SIGNATURE = "a".repeat(64);
const TTL_MS = 59_000;

describe("createRealtimeStsReplayCache (ISS-13122)", () => {
  it("refuses on one instance a signature another instance claimed on the same Redis, under realtime's key", async () => {
    const store = new FakeRedisStore();
    const first = createRealtimeStsReplayCache(store.client());
    const second = createRealtimeStsReplayCache(store.client());

    expect(await first.claim(SIGNATURE, TTL_MS)).toBe(true);
    expect(await second.claim(SIGNATURE, TTL_MS)).toBe(false);
    expect(await second.claim("b".repeat(64), TTL_MS)).toBe(true);
    expect(store.strings.get(stsReplayKey(SIGNATURE))?.px).toBe(TTL_MS);
    expect(stsReplayKey(SIGNATURE)).toBe(`rt:sts-replay:${SIGNATURE}`);
  });
});
