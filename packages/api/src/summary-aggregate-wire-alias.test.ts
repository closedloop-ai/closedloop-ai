import { describe, expect, it } from "vitest";
import {
  deserializeSummaryAggregate,
  type SerializedSummaryAggregate,
  serializeSummaryAggregate,
} from "./utils/agent-component-page-data.ts";
import type { SummaryAggregate } from "./utils/agent-component-summary-aggregate.ts";

function aggregate(locPerDollar: number | null): SummaryAggregate {
  return {
    collaborators: 1,
    components: 2,
    hasVerifiableLocPerDollar: true,
    invocations: 10,
    invocationsExact: true,
    invocationsPluginCoverage: new Map(),
    locPerDollar,
    locPerDollarSampleSize: locPerDollar === null ? 0 : 2,
  };
}

describe("avgLocPerDollar wire alias (ISS-6409)", () => {
  it("emits the legacy key alongside the canonical one", () => {
    const wire = serializeSummaryAggregate(aggregate(30.26));

    expect(wire.locPerDollar).toBeCloseTo(30.26, 2);
    expect(wire.avgLocPerDollar).toBe(wire.locPerDollar);
  });

  it("emits a legacy null rather than a fabricated zero", () => {
    const wire = serializeSummaryAggregate(aggregate(null));

    expect(wire.avgLocPerDollar).toBeNull();
    expect(wire.avgLocPerDollar).not.toBe(0);
  });

  it("does NOT read the legacy key back — it carries the retired estimand", () => {
    const { locPerDollar: _absent, ...legacyOnly } = {
      ...serializeSummaryAggregate(aggregate(30.26)),
      avgLocPerDollar: 1070,
    };

    const hydrated = deserializeSummaryAggregate(
      legacyOnly as SerializedSummaryAggregate
    );

    expect(hydrated.locPerDollar).toBeUndefined();
    expect(hydrated.locPerDollar).not.toBe(1070);
    expect(Object.hasOwn(hydrated, "avgLocPerDollar")).toBe(false);
  });

  it("round-trips the canonical value unchanged", () => {
    const hydrated = deserializeSummaryAggregate(
      serializeSummaryAggregate(aggregate(5.2))
    );

    expect(hydrated.locPerDollar).toBe(5.2);
    expect(serializeSummaryAggregate(hydrated).avgLocPerDollar).toBe(5.2);
  });
});
