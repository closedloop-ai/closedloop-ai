import {
  BranchMetricAvailability,
  BranchMetricDisclosure,
  BranchMetricPullRequestOutcome,
} from "@repo/api/src/types/branch-metrics";
import {
  BranchPhaseAttributionCompleteness,
  type BranchPhaseAttributionResult,
  BranchVisibleLifecyclePhase,
} from "@repo/api/src/types/branch-phase-attribution";
import { describe, expect, it } from "vitest";
import {
  phaseAttributionSegment,
  rollupTotalUsd,
} from "./__tests__/branch-phase-attribution-fixture";
import {
  type BranchDetailMetricInput,
  calculateBranchDetailMetrics,
} from "./branch-detail-outcomes";
import { calculateDetailPenseroPointsPerDollar } from "./branch-detail-pensero-points";

const LIFETIME_LOC = 100;
const BRANCH_COST_USD = 20;
const PENSERO_POINTS = 40;
const EXPECTED_LOC_PER_DOLLAR = 5;
const EXPECTED_POINTS_PER_DOLLAR = 2;

describe("ISS-9814 branch-detail Pensero points per dollar", () => {
  it("pins the fixture the ratios are read against", () => {
    const input = baseInput();
    expect(
      (input.selectedPrAdditions ?? 0) + (input.selectedPrDeletions ?? 0)
    ).toBe(LIFETIME_LOC);
    expect(input.attributedCostUsd).toBe(BRANCH_COST_USD);
  });

  it("AC1: divides summed points by the same cost the LOC ratio uses", () => {
    const metrics = calculateBranchDetailMetrics(
      inputWith({
        points: PENSERO_POINTS,
        hasFailedAcquisitionDay: false,
        hasAmbiguousPoints: false,
        hasUnreadablePointValues: false,
      })
    );

    expect(metrics.penseroPointsPerDollar).toEqual({
      state: BranchMetricAvailability.Partial,
      value: EXPECTED_POINTS_PER_DOLLAR,
      disclosure: BranchMetricDisclosure.PenseroAcquisitionIncomplete,
    });
    expect(metrics.totalCostUsd.value).toBe(BRANCH_COST_USD);
    expect(metrics.locPerDollar.value).toBe(EXPECTED_LOC_PER_DOLLAR);
  });

  it("AC3: a genuine zero-point population is a MEASURED 0, not unavailable", () => {
    const metrics = calculateBranchDetailMetrics(
      inputWith({
        points: 0,
        hasFailedAcquisitionDay: false,
        hasAmbiguousPoints: false,
        hasUnreadablePointValues: false,
      })
    );

    expect(metrics.penseroPointsPerDollar).toEqual({
      state: BranchMetricAvailability.Partial,
      value: 0,
      disclosure: BranchMetricDisclosure.PenseroAcquisitionIncomplete,
    });
    expect(metrics.penseroPointsPerDollar?.state).not.toBe(
      BranchMetricAvailability.Unavailable
    );
  });

  it("AC2: no Pensero numerator omits the field and leaves LOC/$ untouched", () => {
    const metrics = calculateBranchDetailMetrics(inputWith(null));

    expect(metrics.penseroPointsPerDollar).toBeUndefined();
    expect(metrics.locPerDollar.value).toBe(EXPECTED_LOC_PER_DOLLAR);
  });

  it("AC2: the whole bundle is byte-identical to a producer that never knew the field", () => {
    const withoutField = calculateBranchDetailMetrics(baseInput());
    const withExplicitNull = calculateBranchDetailMetrics(inputWith(null));

    expect(withExplicitNull).toEqual(withoutField);
    expect(Object.hasOwn(withoutField, "penseroPointsPerDollar")).toBe(false);
  });

  it("ISS-9930 AC2/AC3: a failed acquisition day names itself and still publishes", () => {
    const metrics = calculateBranchDetailMetrics(
      inputWith({
        points: PENSERO_POINTS,
        hasFailedAcquisitionDay: true,
        hasAmbiguousPoints: false,
        hasUnreadablePointValues: false,
      })
    );

    expect(metrics.penseroPointsPerDollar).toEqual({
      state: BranchMetricAvailability.Partial,
      value: EXPECTED_POINTS_PER_DOLLAR,
      disclosure: BranchMetricDisclosure.PenseroAcquisitionDaysFailed,
    });
  });

  it.each([
    [false, false, false, BranchMetricDisclosure.PenseroAcquisitionIncomplete],
    [true, false, false, BranchMetricDisclosure.PenseroAcquisitionDaysFailed],
    [false, true, false, BranchMetricDisclosure.PenseroAttributionAmbiguous],
    [false, false, true, BranchMetricDisclosure.PenseroPointValuesUnreadable],
    [
      true,
      true,
      false,
      BranchMetricDisclosure.PenseroDaysFailedAndAttributionAmbiguous,
    ],
    [
      true,
      false,
      true,
      BranchMetricDisclosure.PenseroDaysFailedAndPointValuesUnreadable,
    ],
    [
      false,
      true,
      true,
      BranchMetricDisclosure.PenseroAttributionAmbiguousAndPointValuesUnreadable,
    ],
    [
      true,
      true,
      true,
      BranchMetricDisclosure.PenseroDaysFailedAttributionAmbiguousAndPointValuesUnreadable,
    ],
  ])(
    "ISS-10608: days=%s ambiguous=%s values=%s publishes the value with its own disclosure",
    (hasFailedAcquisitionDay, hasAmbiguousPoints, hasUnreadablePointValues, disclosure) => {
      const metrics = calculateBranchDetailMetrics(
        inputWith({
          points: PENSERO_POINTS,
          hasFailedAcquisitionDay,
          hasAmbiguousPoints,
          hasUnreadablePointValues,
        })
      );

      expect(metrics.penseroPointsPerDollar).toEqual({
        state: BranchMetricAvailability.Partial,
        value: EXPECTED_POINTS_PER_DOLLAR,
        disclosure,
      });
    }
  );

  it("refuses a negative point total instead of clamping it to a fake zero", () => {
    const metrics = calculateBranchDetailMetrics(
      inputWith({
        points: -1,
        hasFailedAcquisitionDay: false,
        hasAmbiguousPoints: false,
        hasUnreadablePointValues: false,
      })
    );

    expect(metrics.penseroPointsPerDollar?.state).toBe(
      BranchMetricAvailability.Unavailable
    );
  });

  it("ISS-9930 AC1: no reachable input publishes Complete", () => {
    const inputs = [false, true].flatMap((hasFailedAcquisitionDay) =>
      [false, true].flatMap((hasAmbiguousPoints) =>
        [false, true].flatMap((hasUnreadablePointValues) =>
          [0, PENSERO_POINTS].map((points) =>
            inputWith({
              points,
              hasFailedAcquisitionDay,
              hasAmbiguousPoints,
              hasUnreadablePointValues,
            })
          )
        )
      )
    );

    const disclosures = new Set<string>();
    for (const input of inputs) {
      const result = calculateBranchDetailMetrics(input).penseroPointsPerDollar;
      expect(result?.state).toBe(BranchMetricAvailability.Partial);
      expect(result?.value).not.toBeNull();
      if (result?.state === BranchMetricAvailability.Partial) {
        disclosures.add(result.disclosure);
      }
    }
    expect(disclosures.size).toBe(8);
  });
});

describe("calculateDetailPenseroPointsPerDollar denominator states", () => {
  const numerator = {
    points: PENSERO_POINTS,
    hasFailedAcquisitionDay: false,
    hasAmbiguousPoints: false,
    hasUnreadablePointValues: false,
  };

  it("passes a null-valued denominator state through as its own state", () => {
    expect(
      calculateDetailPenseroPointsPerDollar(numerator, {
        state: BranchMetricAvailability.NotApplicable,
        value: null,
      })
    ).toEqual({ state: BranchMetricAvailability.NotApplicable, value: null });
    expect(
      calculateDetailPenseroPointsPerDollar(numerator, {
        state: BranchMetricAvailability.NoData,
        value: null,
      })
    ).toEqual({ state: BranchMetricAvailability.NoData, value: null });
    expect(
      calculateDetailPenseroPointsPerDollar(numerator, {
        state: BranchMetricAvailability.Unavailable,
        value: null,
      })
    ).toEqual({ state: BranchMetricAvailability.Unavailable, value: null });
  });

  it("treats a partial zero cost as unavailable but a complete zero cost as not applicable", () => {
    expect(
      calculateDetailPenseroPointsPerDollar(numerator, {
        state: BranchMetricAvailability.Partial,
        value: 0,
        disclosure: BranchMetricDisclosure.CostIncomplete,
      })
    ).toEqual({ state: BranchMetricAvailability.Unavailable, value: null });
    expect(
      calculateDetailPenseroPointsPerDollar(numerator, {
        state: BranchMetricAvailability.Complete,
        value: 0,
      })
    ).toEqual({ state: BranchMetricAvailability.NotApplicable, value: null });
  });

  it("divides by a positive partial cost", () => {
    expect(
      calculateDetailPenseroPointsPerDollar(numerator, {
        state: BranchMetricAvailability.Partial,
        value: BRANCH_COST_USD,
        disclosure: BranchMetricDisclosure.CostIncomplete,
      })
    ).toEqual({
      state: BranchMetricAvailability.Partial,
      value: EXPECTED_POINTS_PER_DOLLAR,
      disclosure: BranchMetricDisclosure.PenseroAcquisitionIncomplete,
    });
  });

  it("refuses a non-finite cost the divider cannot use", () => {
    expect(
      calculateDetailPenseroPointsPerDollar(numerator, {
        state: BranchMetricAvailability.Complete,
        value: Number.POSITIVE_INFINITY,
      })
    ).toEqual({ state: BranchMetricAvailability.Unavailable, value: null });
  });
});

function baseInput(): BranchDetailMetricInput {
  const phaseAttribution = attribution();
  return {
    selectedPrAdditions: 80,
    selectedPrDeletions: 20,
    selectedPrLocComplete: true,
    attributedCostUsd: rollupTotalUsd(phaseAttribution),
    phaseAttribution,
    selectedCycle: {
      cycleId: "latest-cycle",
      openedAt: "2026-08-01T10:00:00.000Z",
      terminalAt: "2026-08-01T13:00:00.000Z",
      outcome: BranchMetricPullRequestOutcome.Merged,
      successfulPushes: [
        { cycleId: "latest-cycle", occurredAt: "2026-08-01T11:00:00.000Z" },
      ],
    },
  };
}

function inputWith(
  penseroPoints: BranchDetailMetricInput["penseroPoints"]
): BranchDetailMetricInput {
  return { ...baseInput(), penseroPoints };
}

function attribution(): BranchPhaseAttributionResult {
  const segments = [
    phaseAttributionSegment({
      sessionId: "session-1",
      phase: BranchVisibleLifecyclePhase.Build,
      startMs: Date.parse("2026-08-01T10:30:00.000Z"),
      endMs: Date.parse("2026-08-01T11:30:00.000Z"),
      estimatedCostUsd: BRANCH_COST_USD,
    }),
  ];
  return {
    segments,
    rollups: Object.values(BranchVisibleLifecyclePhase).map((phase) => ({
      phase,
      estimatedCostUsd: segments
        .filter((item) => item.phase === phase)
        .reduce((sum, item) => sum + item.estimatedCostUsd, 0),
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      durationMs: 0,
      sessionCount: 1,
    })),
    coverage: {
      completeness: BranchPhaseAttributionCompleteness.Complete,
      subtotalUsd: BRANCH_COST_USD,
    },
  };
}
