import { describe, expect, it } from "vitest";
import {
  createServiceTimeTracker,
  nextPollIntervalMs,
} from "../sessions-poll-service-time";

describe("nextPollIntervalMs", () => {
  const floorMs = 2000;
  const ceilingMs = 30_000;

  it("returns the floor before any read has been observed", () => {
    expect(
      nextPollIntervalMs({ observedServiceMs: null, floorMs, ceilingMs })
    ).toBe(floorMs);
  });

  it("follows the read cost once it exceeds the floor", () => {
    expect(
      nextPollIntervalMs({ observedServiceMs: 2100, floorMs, ceilingMs })
    ).toBe(2100);
  });

  it("keeps the floor when reads are faster than it", () => {
    expect(
      nextPollIntervalMs({ observedServiceMs: 40, floorMs, ceilingMs })
    ).toBe(floorMs);
  });

  it("caps at the ceiling so a slow read cannot defer the heal forever", () => {
    expect(
      nextPollIntervalMs({ observedServiceMs: 120_000, floorMs, ceilingMs })
    ).toBe(ceilingMs);
  });

  it("falls back to the floor on a non-finite estimate", () => {
    expect(
      nextPollIntervalMs({
        observedServiceMs: Number.NaN,
        floorMs,
        ceilingMs,
      })
    ).toBe(floorMs);
  });

  it("prefers the floor when a caller passes a ceiling below it", () => {
    expect(
      nextPollIntervalMs({ observedServiceMs: 5000, floorMs, ceilingMs: 500 })
    ).toBe(floorMs);
  });
});

describe("createServiceTimeTracker", () => {
  it("has no estimate until a sample lands", () => {
    expect(createServiceTimeTracker().observedMs()).toBeNull();
  });

  it("adopts the first sample outright, then smooths toward later ones", () => {
    const tracker = createServiceTimeTracker(0.5);
    tracker.record(2000);
    expect(tracker.observedMs()).toBe(2000);
    tracker.record(4000);
    expect(tracker.observedMs()).toBe(3000);
  });

  it("damps a single anomalous read rather than slamming the cadence", () => {
    const tracker = createServiceTimeTracker(0.3);
    tracker.record(2000);
    tracker.record(60_000);
    const observed = tracker.observedMs() ?? 0;
    expect(observed).toBeLessThan(30_000);
    expect(observed).toBeGreaterThan(2000);
  });

  it("drops non-finite and negative samples instead of poisoning the estimate", () => {
    const tracker = createServiceTimeTracker();
    tracker.record(2000);
    tracker.record(Number.NaN);
    tracker.record(Number.POSITIVE_INFINITY);
    tracker.record(-500);
    expect(tracker.observedMs()).toBe(2000);
  });
});
