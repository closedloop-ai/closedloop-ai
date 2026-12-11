import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FreshestSessionLagAnomaly } from "../src/main/agent-sync/agent-session-freshness-lag.js";
import type { Observability as ObservabilityClass } from "../src/main/telemetry/observability.js";
import type { EnrichedTelemetryEvent } from "../src/main/telemetry/telemetry-service.js";

const UNMEASURABLE_CATEGORY = "sync.freshest_session_lag.unmeasurable";
const CORRUPT_ROW_RE = /no readable session updated_at/;
const CLOCK_STEP_RE = /ahead of the local clock that acked it/;
const FORBIDDEN_CONTENT = ["session-", "/Users/", "/workspace/"];
const ABSOLUTE_TIMESTAMP_SHAPE = "an absolute date-time";
const ENVELOPE_TIMESTAMP_KEY = "timestamp";
const ABSOLUTE_TIMESTAMP_RE = /\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;

const PINNED_NOW = "2026-08-22T12:34:56.789Z";

async function loadFreshReporter(): Promise<{
  report: (anomaly: FreshestSessionLagAnomaly) => void;
  Observability: typeof ObservabilityClass;
  setTelemetryDeliverable: (predicate: (() => boolean) | null) => void;
}> {
  vi.resetModules();
  const [reporterModule, observabilityModule, readinessModule] =
    await Promise.all([
      import("../src/main/telemetry/sync-freshness-lag-telemetry.js"),
      import("../src/main/telemetry/observability.js"),
      import("../src/main/telemetry/telemetry-delivery-readiness.js"),
    ]);
  return {
    report: reporterModule.reportFreshestSessionLagAnomaly,
    Observability: observabilityModule.Observability,
    setTelemetryDeliverable: readinessModule.setTelemetryDeliverable,
  };
}

function capture(
  harness: Awaited<ReturnType<typeof loadFreshReporter>>,
  deliverable: boolean,
  report: () => void
): EnrichedTelemetryEvent[] {
  const events: EnrichedTelemetryEvent[] = [];
  harness.Observability.init({
    telemetrySend: (event) => {
      if (deliverable) {
        events.push(event);
      }
    },
  });
  harness.setTelemetryDeliverable(() => deliverable);
  try {
    report();
  } finally {
    harness.Observability.reset();
    harness.setTelemetryDeliverable(null);
  }
  return events;
}

function findLeaks(events: EnrichedTelemetryEvent[]): string[] {
  const serialized = JSON.stringify(events.map(scannableEnvelope));
  const leaked = FORBIDDEN_CONTENT.filter((forbidden) =>
    serialized.includes(forbidden)
  );
  if (ABSOLUTE_TIMESTAMP_RE.test(serialized)) {
    leaked.push(ABSOLUTE_TIMESTAMP_SHAPE);
  }
  return leaked;
}

function scannableEnvelope(
  event: EnrichedTelemetryEvent
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(event).filter(([key]) => key !== ENVELOPE_TIMESTAMP_KEY)
  );
}

const NESTED_LEAKED_TIMESTAMP = "2026-03-04T05:06:07.000Z";

const LEAK_FIXTURES = [
  {
    shape: "session-",
    message: "session-4f2ab7 carried no readable updated_at",
  },
  {
    shape: "/Users/",
    message: "could not read /Users/someone/store.sqlite",
  },
  {
    shape: "/workspace/",
    message: "could not read /workspace/checkout/store.sqlite",
  },
  {
    shape: ABSOLUTE_TIMESTAMP_SHAPE,
    message: "row updated_at was 2026-03-04T05:06:07.000Z",
  },
] as const;

describe("reportFreshestSessionLagAnomaly", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(PINNED_NOW));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("reports each kind once, with its own sentence and nothing else", async () => {
    const harness = await loadFreshReporter();
    const { report } = harness;

    const events = capture(harness, true, () => {
      report(FreshestSessionLagAnomaly.UnreadableUpdatedAt);
      report(FreshestSessionLagAnomaly.UnreadableUpdatedAt);
      report(FreshestSessionLagAnomaly.FutureUpdatedAt);
      report(FreshestSessionLagAnomaly.FutureUpdatedAt);
    });

    expect(events).toHaveLength(2);
    expect(events.map((event) => event.category)).toEqual([
      UNMEASURABLE_CATEGORY,
      UNMEASURABLE_CATEGORY,
    ]);
    expect(events.map((event) => event.severity)).toEqual(["error", "error"]);
    expect(events[0]?.message).toMatch(CORRUPT_ROW_RE);
    expect(events[1]?.message).toMatch(CLOCK_STEP_RE);

    expect(findLeaks(events)).toEqual([]);

    expect(events.map((event) => event.timestamp)).toEqual([
      PINNED_NOW,
      PINNED_NOW,
    ]);
  });

  it("stays latched for the rest of the process once both kinds have reported", async () => {
    const harness = await loadFreshReporter();
    const { report } = harness;

    const primed = capture(harness, true, () => {
      report(FreshestSessionLagAnomaly.UnreadableUpdatedAt);
      report(FreshestSessionLagAnomaly.FutureUpdatedAt);
    });
    expect(primed).toHaveLength(2);

    const afterLatch = capture(harness, true, () => {
      report(FreshestSessionLagAnomaly.UnreadableUpdatedAt);
      report(FreshestSessionLagAnomaly.FutureUpdatedAt);
    });

    expect(afterLatch).toEqual([]);
  });

  it("does not burn the latch on a report the lane could not carry (whitlockk)", async () => {
    const harness = await loadFreshReporter();
    const { report } = harness;

    const duringOutage = capture(harness, false, () => {
      report(FreshestSessionLagAnomaly.UnreadableUpdatedAt);
    });
    expect(duringOutage).toEqual([]);

    const afterRecovery = capture(harness, true, () => {
      report(FreshestSessionLagAnomaly.UnreadableUpdatedAt);
    });

    expect(afterRecovery).toHaveLength(1);
    expect(afterRecovery[0]?.category).toBe(UNMEASURABLE_CATEGORY);
    expect(afterRecovery[0]?.message).toMatch(CORRUPT_ROW_RE);
  });

  it("has a redaction scan that still fires on a real leak", async () => {
    const harness = await loadFreshReporter();
    const { report } = harness;

    const clean = capture(harness, true, () => {
      report(FreshestSessionLagAnomaly.UnreadableUpdatedAt);
    });
    expect(clean).toHaveLength(1);
    expect(findLeaks(clean)).toEqual([]);

    expect(LEAK_FIXTURES.map((fixture) => fixture.shape)).toEqual([
      ...FORBIDDEN_CONTENT,
      ABSOLUTE_TIMESTAMP_SHAPE,
    ]);

    for (const fixture of LEAK_FIXTURES) {
      const leaked = clean.map((event) => ({
        ...event,
        message: fixture.message,
      }));
      expect(findLeaks(leaked), fixture.shape).toEqual([fixture.shape]);
    }
  });

  it("sees an absolute timestamp nested under a field also named timestamp", async () => {
    const harness = await loadFreshReporter();
    const { report } = harness;

    const clean = capture(harness, true, () => {
      report(FreshestSessionLagAnomaly.UnreadableUpdatedAt);
    });
    expect(clean).toHaveLength(1);
    expect(findLeaks(clean)).toEqual([]);

    expect(ABSOLUTE_TIMESTAMP_RE.test(clean[0]?.timestamp ?? "")).toBe(true);

    const leaked = clean.map((event) => ({
      ...event,
      diagnostics: {
        ...event.diagnostics,
        extra: { timestamp: NESTED_LEAKED_TIMESTAMP },
      },
    }));

    expect(findLeaks(leaked)).toEqual([ABSOLUTE_TIMESTAMP_SHAPE]);
  });
});
