import type {
  AgentSessionDetail,
  SyncedAgentSessionTokenUsage,
} from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import {
  agentSessionToSessionTableRow,
  resolveSessionRepoLabel,
} from "@repo/app/agents/lib/session-table-row";
import { SESSION_DURATION_ENDED_DETAIL } from "@repo/app/shared/lib/session-trace/timeline-duration";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import {
  buildSessionDetailContent,
  computeSessionLocPerDollar,
  formatSessionLocPerDollar,
} from "../detail-content";
import { deriveCacheWriteTtlBreakdown } from "../session-cache-write-ttl";
import { EVENT_RATE_UNAVAILABLE } from "../session-detail-captions";

function detailDurationLabel(session: AgentSessionDetail): string | null {
  const content = buildSessionDetailContent(session);
  const durationMetric = content.metrics.find(
    (metric) => metric.label === "Duration"
  );
  if (!durationMetric) {
    throw new Error("Duration metric missing from session detail content");
  }
  return durationMetric.value;
}

function overviewDurationLabel(session: AgentSessionDetail): string | null {
  return buildSessionDetailContent(session).overview.durationLabel;
}

type LocPerDollarInput = Pick<
  AgentSessionDetail,
  | "locPerDollar"
  | "klocPerDollar"
  | "mergedAuthoredPrLinesChanged"
  | "authoredPrLinesChanged"
> & {
  estimatedCost: number;
};

function locPerDollarInput(
  overrides: Partial<LocPerDollarInput>
): LocPerDollarInput {
  return {
    estimatedCost: 0,
    ...overrides,
  };
}

function usageRow(
  overrides: Partial<SyncedAgentSessionTokenUsage>
): SyncedAgentSessionTokenUsage {
  return {
    model: "claude-opus-4-5",
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    ...overrides,
  };
}

describe("session Duration parity: table === detail (FEA-4186 / ISS-5131)", () => {
  const NOW = new Date("2026-06-10T22:00:00.000Z");

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("running session: every surface measures startedAt -> now", () => {
    const session = createAgentSessionDetailFixture({
      status: SESSION_STATUS.ACTIVE,
      startedAt: new Date("2026-06-10T12:00:00.000Z"),
      lastActivityAt: new Date("2026-06-10T13:00:00.000Z"),
      updatedAt: new Date("2026-06-10T13:00:00.000Z"),
      endedAt: null,
      wallClock: null,
    });

    const tableLabel = agentSessionToSessionTableRow(
      session,
      resolveSessionRepoLabel(session)
    ).durationLabel;

    expect(tableLabel).toBe("10h 0m");
    expect(detailDurationLabel(session)).toBe("10h 0m");
    expect(overviewDurationLabel(session)).toBe("10h 0m");
  });

  it("terminal session: every surface measures startedAt -> endedAt", () => {
    const session = createAgentSessionDetailFixture({
      status: SESSION_STATUS.INACTIVE,
      startedAt: new Date("2026-06-10T12:00:00.000Z"),
      lastActivityAt: new Date("2026-06-10T12:20:00.000Z"),
      endedAt: new Date("2026-06-10T12:30:00.000Z"),
      wallClock: null,
    });

    const tableLabel = agentSessionToSessionTableRow(
      session,
      resolveSessionRepoLabel(session)
    ).durationLabel;

    expect(tableLabel).toBe("30m 0s");
    expect(detailDurationLabel(session)).toBe("30m 0s");
    expect(overviewDurationLabel(session)).toBe("30m 0s");
  });

  it("ISS-5131: a terminal session's Duration ignores lastActivityAt, updatedAt AND wallClock", () => {
    const session = createAgentSessionDetailFixture({
      status: SESSION_STATUS.INACTIVE,
      startedAt: new Date("2026-07-28T14:58:31.028Z"),
      endedAt: new Date("2026-07-29T22:02:53.365Z"),
      lastActivityAt: new Date("2026-08-04T17:28:37.425Z"),
      updatedAt: new Date("2026-08-04T17:58:39.726Z"),
      wallClock: "170h 30m",
    });

    const tableLabel = agentSessionToSessionTableRow(
      session,
      resolveSessionRepoLabel(session)
    ).durationLabel;

    expect(tableLabel).toBe("31h 4m");
    expect(detailDurationLabel(session)).toBe("31h 4m");
    expect(overviewDurationLabel(session)).toBe("31h 4m");
    expect(tableLabel).not.toBe("170h 30m");
    expect(tableLabel).not.toBe("170h 19m");
  });

  it("ISS-5131: a terminal session with no end instant renders nothing on every surface", () => {
    const session = createAgentSessionDetailFixture({
      status: SESSION_STATUS.INACTIVE,
      startedAt: new Date("2026-06-10T12:00:00.000Z"),
      lastActivityAt: new Date("2026-06-10T12:20:00.000Z"),
      endedAt: null,
      wallClock: null,
    });

    expect(
      agentSessionToSessionTableRow(session, resolveSessionRepoLabel(session))
        .durationLabel
    ).toBeNull();
    expect(detailDurationLabel(session)).toBeNull();
    expect(overviewDurationLabel(session)).toBeNull();
  });

  it("the two detail Duration surfaces share one caption", () => {
    const session = createAgentSessionDetailFixture({
      status: SESSION_STATUS.INACTIVE,
      startedAt: new Date("2026-06-10T12:00:00.000Z"),
      endedAt: new Date("2026-06-10T12:30:00.000Z"),
      wallClock: null,
    });

    const content = buildSessionDetailContent(session);
    const cardDetail = content.metrics.find(
      (metric) => metric.label === "Duration"
    )?.detail;

    expect(content.overview.durationDetail).toBe(SESSION_DURATION_ENDED_DETAIL);
    expect(cardDetail).toBe(content.overview.durationDetail);
  });

  it("ISS-4675: the Overview event RATE divides by the same span the Duration shows", () => {
    const session = createAgentSessionDetailFixture({
      status: SESSION_STATUS.INACTIVE,
      startedAt: new Date("2026-06-10T12:00:00.000Z"),
      endedAt: new Date("2026-06-10T12:05:00.000Z"),
      lastActivityAt: new Date("2026-06-10T12:20:00.000Z"),
      wallClock: "5m",
      events: buildRateEvents(20),
    });

    const content = buildSessionDetailContent(session);

    expect(content.overview.durationLabel).toBe("5m 0s");
    expect(content.overview.totalEvents).toBe(20);
    expect(content.overview.eventRateHint).toBe("4 events / min");
    expect(content.overview.eventRateHint).not.toBe("1 events / min");
  });

  it("ISS-4675: SAYS the rate is unavailable when the duration is unresolvable, rather than flooring to 1 minute or going silent", () => {
    const session = createAgentSessionDetailFixture({
      status: SESSION_STATUS.INACTIVE,
      startedAt: new Date("not-a-date"),
      endedAt: new Date("2026-06-10T12:30:00.000Z"),
      wallClock: null,
      events: buildRateEvents(20),
    });

    const content = buildSessionDetailContent(session);

    expect(content.overview.totalEvents).toBe(20);
    expect(content.overview.eventRateHint).toBe(EVENT_RATE_UNAVAILABLE);
    expect(content.overview.eventRateHint).not.toContain("20 events");
    expect(content.overview.durationLabel).toBeNull();
  });

  it("ISS-4675: divides by FRACTIONAL minutes, so a sub-minute span reports the rate the reader can compute", () => {
    const session = createAgentSessionDetailFixture({
      status: SESSION_STATUS.INACTIVE,
      startedAt: new Date("2026-06-10T12:00:00.000Z"),
      endedAt: new Date("2026-06-10T12:00:30.000Z"),
      wallClock: null,
      events: buildRateEvents(60),
    });

    const content = buildSessionDetailContent(session);

    expect(content.overview.durationLabel).toBe("30s");
    expect(content.overview.eventRateHint).toBe("120 events / min");
    expect(content.overview.eventRateHint).not.toBe("60 events / min");
  });

  it("ISS-4675: reports NO rate for a zero-length span rather than fabricating one", () => {
    const session = createAgentSessionDetailFixture({
      status: SESSION_STATUS.INACTIVE,
      startedAt: new Date("2026-06-10T12:00:00.000Z"),
      endedAt: new Date("2026-06-10T12:00:00.000Z"),
      wallClock: "0s",
      events: buildRateEvents(40),
    });

    const content = buildSessionDetailContent(session);

    expect(content.overview.durationLabel).toBeNull();
    expect(content.overview.eventRateHint).toBe(EVENT_RATE_UNAVAILABLE);
    expect(content.overview.eventRateHint).not.toContain("40 events");
  });
});

describe("deriveCacheWriteTtlBreakdown (FEA-3419)", () => {
  it("derives the 5m/1h split from the typed per-model token usage", () => {
    expect(
      deriveCacheWriteTtlBreakdown([
        usageRow({
          cacheWriteTokens: 1290,
          cacheWrite5mTokens: 1234,
          cacheWrite1hTokens: 56,
        }),
      ])
    ).toEqual({
      ephemeral5mInputTokens: 1234,
      ephemeral1hInputTokens: 56,
    });
  });

  it("sums the split across models in a mixed-model session", () => {
    expect(
      deriveCacheWriteTtlBreakdown([
        usageRow({
          model: "claude-opus-4-5",
          cacheWriteTokens: 200,
          cacheWrite5mTokens: 50,
          cacheWrite1hTokens: 150,
        }),
        usageRow({
          model: "claude-haiku-4",
          cacheWriteTokens: 400,
          cacheWrite5mTokens: 400,
          cacheWrite1hTokens: 0,
        }),
        usageRow({ model: "claude-sonnet-4", cacheWriteTokens: 90 }),
      ])
    ).toEqual({ ephemeral5mInputTokens: 450, ephemeral1hInputTokens: 150 });
  });

  it("returns null when the split is entirely zero (reported-zero hides the row)", () => {
    expect(
      deriveCacheWriteTtlBreakdown([
        usageRow({ cacheWrite5mTokens: 0, cacheWrite1hTokens: 0 }),
      ])
    ).toBeNull();
  });

  it("still surfaces the row when only one TTL bucket is non-zero", () => {
    expect(
      deriveCacheWriteTtlBreakdown([
        usageRow({
          cacheWriteTokens: 800,
          cacheWrite5mTokens: 0,
          cacheWrite1hTokens: 800,
        }),
      ])
    ).toEqual({ ephemeral5mInputTokens: 0, ephemeral1hInputTokens: 800 });
  });

  it("returns null when NO model reported a breakdown (absent provenance)", () => {
    expect(
      deriveCacheWriteTtlBreakdown([usageRow({ cacheWriteTokens: 500 })])
    ).toBeNull();
    expect(
      deriveCacheWriteTtlBreakdown([
        usageRow({
          cacheWriteTokens: 500,
          cacheWrite5mTokens: null,
          cacheWrite1hTokens: null,
        }),
      ])
    ).toBeNull();
    expect(deriveCacheWriteTtlBreakdown([])).toBeNull();
    expect(deriveCacheWriteTtlBreakdown(undefined)).toBeNull();
  });

  it("reads defensively against malformed wire values", () => {
    expect(
      deriveCacheWriteTtlBreakdown([
        usageRow({
          cacheWriteTokens: 100,
          cacheWrite5mTokens: 10.9,
          cacheWrite1hTokens: Number.NaN,
        }),
      ])
    ).toEqual({ ephemeral5mInputTokens: 10, ephemeral1hInputTokens: 0 });
    expect(
      deriveCacheWriteTtlBreakdown([
        usageRow({
          cacheWriteTokens: 100,
          cacheWrite5mTokens: -5,
          cacheWrite1hTokens: -7,
        }),
      ])
    ).toBeNull();
  });
});

describe("computeSessionLocPerDollar (FEA-3630)", () => {
  it("computes LOC/$ for a normal session (merged authored-PR lines / cost)", () => {
    expect(
      computeSessionLocPerDollar(
        locPerDollarInput({
          mergedAuthoredPrLinesChanged: 1000,
          estimatedCost: 2,
        })
      )
    ).toBeCloseTo(500, 10);
    expect(
      computeSessionLocPerDollar(
        locPerDollarInput({
          mergedAuthoredPrLinesChanged: 5000,
          estimatedCost: 2.5,
        })
      )
    ).toBeCloseTo(2000, 10);
  });

  it("returns null (never Infinity/NaN) for a $0 or negative cost session", () => {
    expect(
      computeSessionLocPerDollar(
        locPerDollarInput({
          mergedAuthoredPrLinesChanged: 1000,
          estimatedCost: 0,
        })
      )
    ).toBeNull();
    expect(
      computeSessionLocPerDollar(
        locPerDollarInput({
          mergedAuthoredPrLinesChanged: 1000,
          estimatedCost: -1,
        })
      )
    ).toBeNull();
  });

  it("divides a MEASURED zero merged population into a real 0, not a placeholder", () => {
    expect(
      computeSessionLocPerDollar(
        locPerDollarInput({ mergedAuthoredPrLinesChanged: 0, estimatedCost: 5 })
      )
    ).toBe(0);
  });

  it("returns null when the merged numerator is absent or explicitly null", () => {
    expect(
      computeSessionLocPerDollar(locPerDollarInput({ estimatedCost: 5 }))
    ).toBeNull();
    expect(
      computeSessionLocPerDollar(
        locPerDollarInput({
          mergedAuthoredPrLinesChanged: null,
          estimatedCost: 5,
        })
      )
    ).toBeNull();
  });

  it("passes a server-projected MEASURED zero through instead of collapsing it", () => {
    expect(
      computeSessionLocPerDollar(
        locPerDollarInput({ locPerDollar: 0, estimatedCost: 5 })
      )
    ).toBe(0);
  });

  it("keeps a server-projected null as the producer's honest unavailable", () => {
    expect(
      computeSessionLocPerDollar(
        locPerDollarInput({
          locPerDollar: null,
          mergedAuthoredPrLinesChanged: 1000,
          estimatedCost: 5,
        })
      )
    ).toBeNull();
  });

  it("prefers the server-projected locPerDollar over the local derivation", () => {
    expect(
      computeSessionLocPerDollar({
        ...locPerDollarInput({
          mergedAuthoredPrLinesChanged: 1000,
          estimatedCost: 2,
        }),
        locPerDollar: 0.42,
      })
    ).toBe(0.42);
  });

  it("preserves a server-projected null locPerDollar", () => {
    expect(
      computeSessionLocPerDollar({
        ...locPerDollarInput({
          mergedAuthoredPrLinesChanged: 1000,
          estimatedCost: 2,
        }),
        locPerDollar: null,
      })
    ).toBeNull();
  });

  it("falls back to the local derivation when the server omits locPerDollar", () => {
    expect(
      computeSessionLocPerDollar({
        ...locPerDollarInput({
          mergedAuthoredPrLinesChanged: 1000,
          estimatedCost: 2,
        }),
        locPerDollar: undefined,
      })
    ).toBeCloseTo(500, 10);
  });

  it("scales a version-skewed producer's legacy klocPerDollar into LOC/$", () => {
    expect(
      computeSessionLocPerDollar({
        ...locPerDollarInput({
          mergedAuthoredPrLinesChanged: 1000,
          estimatedCost: 2,
        }),
        locPerDollar: undefined,
        klocPerDollar: 0.5,
      })
    ).toBeCloseTo(500, 10);
  });

  it("preserves a version-skewed producer's explicit null klocPerDollar", () => {
    expect(
      computeSessionLocPerDollar({
        ...locPerDollarInput({
          mergedAuthoredPrLinesChanged: 1000,
          estimatedCost: 2,
        }),
        locPerDollar: undefined,
        klocPerDollar: null,
      })
    ).toBeNull();
  });
});

describe("formatSessionLocPerDollar (FEA-3630)", () => {
  it("formats a normal ratio with the shared adaptive precision", () => {
    expect(
      formatSessionLocPerDollar(
        locPerDollarInput({
          mergedAuthoredPrLinesChanged: 1000,
          estimatedCost: 2,
        })
      )
    ).toBe("500");
  });

  it("keeps the reported 4,004-line / $4,574.72 session off 0.00", () => {
    const rendered = formatSessionLocPerDollar(
      locPerDollarInput({
        mergedAuthoredPrLinesChanged: 4004,
        estimatedCost: 4574.72,
      })
    );
    expect(rendered).toBe("0.88");
    expect(rendered).not.toBe("0.00");
  });

  it("renders the not-applicable placeholder for an unpriced or unknowable ratio", () => {
    expect(
      formatSessionLocPerDollar(
        locPerDollarInput({
          mergedAuthoredPrLinesChanged: 1000,
          estimatedCost: 0,
        })
      )
    ).toBe("—");
    expect(
      formatSessionLocPerDollar(locPerDollarInput({ estimatedCost: 5 }))
    ).toBe("—");
    expect(
      formatSessionLocPerDollar(
        locPerDollarInput({
          mergedAuthoredPrLinesChanged: null,
          estimatedCost: 5,
        })
      )
    ).toBe("—");
  });

  it("renders a measured-zero merged population as a number, never the placeholder", () => {
    const rendered = formatSessionLocPerDollar(
      locPerDollarInput({ mergedAuthoredPrLinesChanged: 0, estimatedCost: 5 })
    );
    expect(rendered).toBe("0.00");
    expect(rendered).not.toBe("—");
  });
});

describe("computeSessionLocPerDollar merged-PR numerator (ISS-9964)", () => {
  it("derives the ratio from the merged authored-PR LOC in the client fallback", () => {
    const value = computeSessionLocPerDollar(
      locPerDollarInput({
        mergedAuthoredPrLinesChanged: 8000,
        estimatedCost: 434.69,
      })
    );
    expect(value).toBeCloseTo(8000 / 434.69, 12);
    expect(value ?? 0).toBeGreaterThan(0.01);
  });

  it("treats a legacy-only producer as NOT KNOWABLE, not as a merged total", () => {
    expect(
      computeSessionLocPerDollar(
        locPerDollarInput({
          authoredPrLinesChanged: 8000,
          estimatedCost: 434.69,
        })
      )
    ).toBeNull();
  });

  it("still defers to a server-projected locPerDollar over the local numerator", () => {
    expect(
      computeSessionLocPerDollar({
        ...locPerDollarInput({
          mergedAuthoredPrLinesChanged: 8000,
          estimatedCost: 434.69,
        }),
        locPerDollar: 0.42,
      })
    ).toBe(0.42);
  });
});

describe("session detail Cost metric honesty (ISS-4418)", () => {
  it("renders — for a zero-usage subscription session, not $0.00", () => {
    const session = createAgentSessionDetailFixture({
      billingMode: "pro",
      estimatedCost: 0,
      turns: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      toolUseCount: 0,
      model: null,
      tokenUsageByModel: [],
    });

    const costMetric = detailCostMetric(session);
    expect(costMetric.value).toBe("—");
    expect(costMetric.info).toBeUndefined();
  });

  it("renders — for a zero-usage unknown-billing session (unchanged)", () => {
    const session = createAgentSessionDetailFixture({
      billingMode: null,
      estimatedCost: 0,
      turns: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      toolUseCount: 0,
      model: null,
      tokenUsageByModel: [],
    });

    expect(detailCostMetric(session).value).toBe("—");
  });

  it("keeps the covered cost + subscription tooltip for a subscription session that did work", () => {
    const session = createAgentSessionDetailFixture({
      billingMode: "pro",
      estimatedCost: 0,
      inputTokens: 50_000,
      outputTokens: 10_000,
      model: "claude-opus-4",
    });

    const costMetric = detailCostMetric(session);
    expect(costMetric.value).toBe("$0.00");
    expect(costMetric.info?.what).toBe("Billed through your subscription");
  });
});

function detailCostMetric(session: AgentSessionDetail): {
  value: string;
  info?: { what: string };
} {
  const content = buildSessionDetailContent(session);
  const costMetric = content.metrics.find((metric) => metric.label === "Cost");
  if (!costMetric) {
    throw new Error("Cost metric missing from session detail content");
  }
  if (costMetric.value === null) {
    throw new Error("Cost metric value unexpectedly absent");
  }
  return { ...costMetric, value: costMetric.value };
}

function buildRateEvents(count: number): AgentSessionDetail["events"] {
  return Array.from({ length: count }, (_unused, index) => ({
    externalEventId: `rate-event-${index}`,
    agentExternalId: "agent-main",
    eventType: "tool_use",
    summary: "Rate denominator fixture event.",
    createdAt: new Date(
      new Date("2026-06-10T12:00:00.000Z").getTime() + index * 1000
    ).toISOString(),
  }));
}
