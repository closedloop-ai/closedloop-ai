import { afterEach, describe, expect, it, vi } from "vitest";
import { createRateLimiter } from "../rate-limiter";

describe("createRateLimiter", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("limits after maxPerWindow events in the window", () => {
    const limiter = createRateLimiter(2, 10_000);
    expect(limiter.isRateLimited("k")).toBe(false);
    expect(limiter.isRateLimited("k")).toBe(false);
    expect(limiter.isRateLimited("k")).toBe(true);
  });

  it("tracks keys independently", () => {
    const limiter = createRateLimiter(1, 10_000);
    expect(limiter.isRateLimited("a")).toBe(false);
    expect(limiter.isRateLimited("b")).toBe(false);
    expect(limiter.isRateLimited("a")).toBe(true);
  });

  it("prune() evicts keys whose window has aged out but keeps active keys", () => {
    vi.useFakeTimers();
    const startedAt = new Date("2026-01-01T00:00:00.000Z").getTime();
    vi.setSystemTime(startedAt);

    const limiter = createRateLimiter(5, 20);
    limiter.isRateLimited("stale");
    vi.setSystemTime(startedAt + 40);
    limiter.isRateLimited("fresh");

    limiter.prune();

    const probe = createRateLimiter(1, 20);
    probe.isRateLimited("x");
    expect(probe.isRateLimited("x")).toBe(true);

    const limiter2 = createRateLimiter(1, 20);
    limiter2.isRateLimited("stale");
    vi.setSystemTime(startedAt + 80);
    limiter2.prune();
    expect(limiter2.isRateLimited("stale")).toBe(false);
  });

  it("remove() clears a key's window immediately", () => {
    const limiter = createRateLimiter(1, 10_000);
    limiter.isRateLimited("k");
    expect(limiter.isRateLimited("k")).toBe(true);
    limiter.remove("k");
    expect(limiter.isRateLimited("k")).toBe(false);
  });
});
