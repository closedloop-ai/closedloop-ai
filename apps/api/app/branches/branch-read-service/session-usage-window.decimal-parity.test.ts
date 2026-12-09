import { describe, expect, it } from "vitest";
import type { SessionSpendEvent } from "./session-usage-window";
import {
  numberFromDecimal,
  windowedSpendBySession,
} from "./session-usage-window";

function decimalLike(value: string): { toString(): string } {
  return { toString: () => value };
}

const sessionId = "session-1";

describe("branch session-usage Decimal→number parity", () => {
  it("prices a Decimal-like estimatedCost identically for both spend paths", () => {
    const cost = decimalLike("1.234567");
    const event: SessionSpendEvent = {
      agentSessionId: sessionId,
      eventCreatedAt: new Date("2026-01-01T00:00:00.000Z"),
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      estimatedCost: cost,
    };

    const windowed = windowedSpendBySession([event], undefined);
    const windowedCost = windowed.get(sessionId)?.estimatedCostUsd;

    const lifetimeCost = numberFromDecimal(cost);

    expect(windowedCost).toBe(lifetimeCost);
    expect(windowedCost).toBe(1.234_567);
    expect(windowed.get(sessionId)?.hasPricedCost).toBe(true);
  });

  it("sums multiple in-window events to the same total the lifetime helper yields", () => {
    const costs = ["0.5", "1.25", "2.75"];
    const events: SessionSpendEvent[] = costs.map((value, index) => ({
      agentSessionId: sessionId,
      eventCreatedAt: new Date(`2026-01-0${index + 1}T00:00:00.000Z`),
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      estimatedCost: decimalLike(value),
    }));

    const windowed = windowedSpendBySession(events, undefined);
    const windowedTotal = windowed.get(sessionId)?.estimatedCostUsd;

    const lifetimeTotal = costs.reduce(
      (sum, value) => sum + numberFromDecimal(decimalLike(value)),
      0
    );

    expect(windowedTotal).toBe(lifetimeTotal);
    expect(windowedTotal).toBe(4.5);
    expect(windowed.get(sessionId)?.hasPricedCost).toBe(true);
  });

  it("converts a numeric estimatedCost without a toString round-trip", () => {
    expect(numberFromDecimal(3.14)).toBe(3.14);
  });

  it("lets an unknown nullable token-event cost contribute nothing", () => {
    expect(numberFromDecimal(null)).toBe(0);
  });

  it("does not mark a nullable token-event cost as priced", () => {
    const event: SessionSpendEvent = {
      agentSessionId: sessionId,
      eventCreatedAt: new Date("2026-01-01T00:00:00.000Z"),
      inputTokens: 1,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      estimatedCost: null,
    };

    const windowed = windowedSpendBySession([event], undefined);

    expect(windowed.get(sessionId)?.estimatedCostUsd).toBe(0);
    expect(windowed.get(sessionId)?.hasPricedCost).toBe(false);
  });
});
