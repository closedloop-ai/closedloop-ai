import { describe, expect, it } from "vitest";
import { KPI_NO_VALUE } from "../format-utils";
import {
  MATCHING_TOTAL_PENDING,
  MATCHING_TOTAL_UNAVAILABLE,
  type MatchingTotal,
  MatchingTotalPhase,
} from "../matching-total";
import {
  resolveSessionCost,
  resolveSessionCostAggregate,
  SESSION_COST_PENDING,
  SESSION_COST_UNAVAILABLE,
  type SessionCost,
  SessionCostPhase,
  sessionCostCardFields,
  sessionCostCoverageCaption,
  sessionCostPerArtifact,
} from "../session-cost";

const exact = (total: number): MatchingTotal => ({
  phase: MatchingTotalPhase.Exact,
  total,
});
const complete = (amountUsd: number): SessionCost => ({
  phase: SessionCostPhase.Complete,
  amountUsd,
});
const COVERAGE = { measuredCount: 2, populationCount: 3 };

describe("resolveSessionCost (ISS-14615)", () => {
  it("states a full-population amount, a measured zero included", () => {
    expect(resolveSessionCost({ totalUsd: 0 })).toEqual(complete(0));
    expect(resolveSessionCost({ totalUsd: 4.5, subtotalUsd: 1 })).toEqual(
      complete(4.5)
    );
  });

  it("reports a known subtotal with its coverage when partial", () => {
    expect(resolveSessionCost({ coverage: COVERAGE, subtotalUsd: 8 })).toEqual({
      phase: SessionCostPhase.Partial,
      amountUsd: 8,
      coverage: COVERAGE,
    });
  });

  it("is unavailable for a subtotal no coverage backs", () => {
    expect(resolveSessionCost({ subtotalUsd: 8 })).toBe(
      SESSION_COST_UNAVAILABLE
    );
    expect(
      resolveSessionCost({
        coverage: { measuredCount: 0, populationCount: 3 },
        subtotalUsd: 8,
      })
    ).toBe(SESSION_COST_UNAVAILABLE);
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY, "4.5", null, undefined])(
    "never states the impossible amount %s",
    (totalUsd) => {
      expect(resolveSessionCost({ totalUsd })).toBe(SESSION_COST_UNAVAILABLE);
    }
  );

  it("lets a failure outrank a pending read", () => {
    expect(resolveSessionCost({ failed: true, pending: true })).toBe(
      SESSION_COST_UNAVAILABLE
    );
    expect(resolveSessionCost({ pending: true, totalUsd: 1 })).toBe(
      SESSION_COST_PENDING
    );
  });
});

describe("resolveSessionCostAggregate (ISS-14615)", () => {
  it("reads a complete aggregate", () => {
    expect(
      resolveSessionCostAggregate({
        aggregate: { measuredCount: 3, populationCount: 3, totalUsd: 2.25 },
      })
    ).toEqual(complete(2.25));
  });

  it("reads a partial aggregate as its subtotal and coverage", () => {
    expect(
      resolveSessionCostAggregate({
        aggregate: {
          measuredCount: 2,
          measuredSubsetTotalUsd: 1.5,
          populationCount: 3,
        },
      })
    ).toEqual({
      phase: SessionCostPhase.Partial,
      amountUsd: 1.5,
      coverage: COVERAGE,
    });
  });

  it("is unavailable when an older producer omits the field", () => {
    expect(resolveSessionCostAggregate({ aggregate: undefined })).toBe(
      SESSION_COST_UNAVAILABLE
    );
  });

  it("is unavailable for a malformed aggregate", () => {
    expect(
      resolveSessionCostAggregate({
        aggregate: { measuredCount: 4, populationCount: 3, totalUsd: 1 },
      })
    ).toBe(SESSION_COST_UNAVAILABLE);
    expect(
      resolveSessionCostAggregate({
        aggregate: { measuredCount: 1, populationCount: 1, totalUsd: -2 },
      })
    ).toBe(SESSION_COST_UNAVAILABLE);
  });

  it("is unavailable when every member's cost is unknown", () => {
    expect(
      resolveSessionCostAggregate({
        aggregate: { measuredCount: 0, populationCount: 5 },
      })
    ).toBe(SESSION_COST_UNAVAILABLE);
  });
});

describe("sessionCostCardFields (ISS-14615)", () => {
  it("keeps pending, unavailable, zero and partial distinct", () => {
    expect(sessionCostCardFields(SESSION_COST_PENDING)).toEqual({
      loading: true,
      value: null,
    });
    expect(sessionCostCardFields(SESSION_COST_UNAVAILABLE)).toEqual({
      loading: false,
      value: null,
    });
    expect(sessionCostCardFields(complete(0))).toEqual({
      loading: false,
      value: "$0.00",
    });
    expect(
      sessionCostCardFields({
        phase: SessionCostPhase.Partial,
        amountUsd: 8,
        coverage: COVERAGE,
      })
    ).toEqual({
      detail: sessionCostCoverageCaption(COVERAGE),
      loading: false,
      value: "$8.00",
    });
  });

  it("never formats a stated amount as the no-data dash", () => {
    expect(sessionCostCardFields(complete(12.5)).value).not.toBe(KPI_NO_VALUE);
  });
});

describe("sessionCostPerArtifact (ISS-14621)", () => {
  it("divides the attributed cost by the matching total", () => {
    expect(sessionCostPerArtifact(complete(9), exact(3))).toEqual(complete(3));
  });

  it("states zero only for known zero spend with a positive count", () => {
    expect(sessionCostPerArtifact(complete(0), exact(4))).toEqual(complete(0));
    expect(sessionCostPerArtifact(complete(0), exact(0))).toBe(
      SESSION_COST_UNAVAILABLE
    );
  });

  it("takes the dash when no artifacts match or either input is unavailable", () => {
    expect(sessionCostPerArtifact(complete(5), exact(0))).toBe(
      SESSION_COST_UNAVAILABLE
    );
    expect(sessionCostPerArtifact(SESSION_COST_UNAVAILABLE, exact(3))).toBe(
      SESSION_COST_UNAVAILABLE
    );
    expect(
      sessionCostPerArtifact(complete(5), MATCHING_TOTAL_UNAVAILABLE)
    ).toBe(SESSION_COST_UNAVAILABLE);
  });

  it("is pending while either input is read, unless the other has failed", () => {
    expect(sessionCostPerArtifact(SESSION_COST_PENDING, exact(3))).toBe(
      SESSION_COST_PENDING
    );
    expect(sessionCostPerArtifact(complete(5), MATCHING_TOTAL_PENDING)).toBe(
      SESSION_COST_PENDING
    );
    expect(
      sessionCostPerArtifact(SESSION_COST_PENDING, MATCHING_TOTAL_UNAVAILABLE)
    ).toBe(SESSION_COST_UNAVAILABLE);
  });

  it.each([exact(4), MATCHING_TOTAL_PENDING, MATCHING_TOTAL_UNAVAILABLE])(
    "averages a partial cost over its known artifacts only, keeping its coverage (ISS-15222): %o",
    (matchingTotal) => {
      expect(
        sessionCostPerArtifact(
          { phase: SessionCostPhase.Partial, amountUsd: 8, coverage: COVERAGE },
          matchingTotal
        )
      ).toEqual({
        phase: SessionCostPhase.Partial,
        amountUsd: 4,
        coverage: COVERAGE,
      });
    }
  );
});
