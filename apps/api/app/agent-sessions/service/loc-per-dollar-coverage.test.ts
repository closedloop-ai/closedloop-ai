import { describe, expect, it } from "vitest";
import {
  foldLocPerDollarCoverage,
  type LocPerDollarCoverageBasis,
  type LocPerDollarCoverageCounts,
} from "./loc-per-dollar-coverage";

const COMPLETE = "complete";
const MISSING = "missing";
const STALE = "stale";
const MIGRATION_PENDING = "migration_pending";
const COST_BASIS_EXCLUDED = "cost_basis_excluded";
const FAILED = "failed";

function coveredCounts(
  overrides: Partial<LocPerDollarCoverageCounts> = {}
): LocPerDollarCoverageCounts {
  return {
    numeratorSessionCount: 4,
    coveredNumeratorSessionCount: 4,
    migrationPendingSessionCount: 0,
    unrevisionedSessionCount: 0,
    ...overrides,
  };
}

function wholeBasis(
  overrides: Partial<LocPerDollarCoverageBasis> = {}
): LocPerDollarCoverageBasis {
  return {
    denominatorSessionCount: 12,
    costBasisCoveredUsd: 40,
    costBasisExcludedUsd: 0,
    ...overrides,
  };
}

describe("foldLocPerDollarCoverage — the fail-closed verdict", () => {
  it("reports complete when the denominator covers the numerator and omits no spend", () => {
    const coverage = foldLocPerDollarCoverage(coveredCounts(), wholeBasis());

    expect(coverage.state).toBe(COMPLETE);
    expect(coverage.excludedSessionCount).toBe(0);
  });

  it("reports missing when numerator-bearing sessions are absent from the denominator (AC4)", () => {
    const coverage = foldLocPerDollarCoverage(
      coveredCounts({
        numeratorSessionCount: 4,
        coveredNumeratorSessionCount: 3,
      }),
      wholeBasis()
    );

    expect(coverage.state).toBe(MISSING);
    expect(coverage.excludedSessionCount).toBe(1);
    expect(coverage.numeratorSessionCount).toBe(4);
  });

  it("reports migration_pending while a chunked replacement is staged and uncommitted", () => {
    const coverage = foldLocPerDollarCoverage(
      coveredCounts({ migrationPendingSessionCount: 1 }),
      wholeBasis()
    );

    expect(coverage.state).toBe(MIGRATION_PENDING);
  });

  it("reports stale when a numerator session's cost was never revision-stamped", () => {
    const coverage = foldLocPerDollarCoverage(
      coveredCounts({ unrevisionedSessionCount: 2 }),
      wholeBasis()
    );

    expect(coverage.state).toBe(STALE);
  });

  it("reports cost_basis_excluded when the divisor's ledger omits this cohort's spend (ISS-6526)", () => {
    const coverage = foldLocPerDollarCoverage(
      coveredCounts(),
      wholeBasis({ costBasisCoveredUsd: 10, costBasisExcludedUsd: 90 })
    );

    expect(coverage.state).toBe(COST_BASIS_EXCLUDED);
    expect(coverage.costBasisExcludedUsd).toBe(90);
    expect(coverage.costBasisCoveredUsd).toBe(10);
  });

  it("suppresses the ratio for the whole staged window of a revision bump, and only then restores it (AC5)", () => {
    const beforeBump = foldLocPerDollarCoverage(coveredCounts(), wholeBasis());
    expect(beforeBump.state).toBe(COMPLETE);

    const midBump = foldLocPerDollarCoverage(
      coveredCounts({ migrationPendingSessionCount: 1 }),
      wholeBasis()
    );
    expect(midBump.state).toBe(MIGRATION_PENDING);

    const afterBump = foldLocPerDollarCoverage(
      coveredCounts({ migrationPendingSessionCount: 0 }),
      wholeBasis()
    );
    expect(afterBump.state).toBe(COMPLETE);
  });

  it("does not fault a denominator that is wider than the numerator — no-push work still counts (AC3)", () => {
    const coverage = foldLocPerDollarCoverage(
      coveredCounts({
        numeratorSessionCount: 2,
        coveredNumeratorSessionCount: 2,
      }),
      wholeBasis({ denominatorSessionCount: 200 })
    );

    expect(coverage.state).toBe(COMPLETE);
    expect(coverage.denominatorSessionCount).toBe(200);
    expect(coverage.excludedSessionCount).toBe(0);
  });

  it("reports failed, never complete, when the probe did not complete", () => {
    const coverage = foldLocPerDollarCoverage(null, wholeBasis());

    expect(coverage.state).toBe(FAILED);
    expect(coverage.state).not.toBe(COMPLETE);
    expect(coverage.numeratorSessionCount).toBe(0);
    expect(coverage.excludedSessionCount).toBe(0);
    expect(coverage.denominatorSessionCount).toBe(12);
    expect(coverage.costBasisCoveredUsd).toBe(40);
  });

  it("treats an empty numerator cohort as complete, not as a coverage failure", () => {
    const coverage = foldLocPerDollarCoverage(
      coveredCounts({
        numeratorSessionCount: 0,
        coveredNumeratorSessionCount: 0,
        migrationPendingSessionCount: 0,
        unrevisionedSessionCount: 0,
      }),
      wholeBasis({ costBasisExcludedUsd: 500 })
    );

    expect(coverage.state).toBe(COMPLETE);
  });
});

describe("foldLocPerDollarCoverage — precedence", () => {
  it("ranks migration_pending above every other condition", () => {
    const coverage = foldLocPerDollarCoverage(
      coveredCounts({
        numeratorSessionCount: 4,
        coveredNumeratorSessionCount: 1,
        migrationPendingSessionCount: 1,
        unrevisionedSessionCount: 3,
      }),
      wholeBasis({ costBasisExcludedUsd: 90 })
    );

    expect(coverage.state).toBe(MIGRATION_PENDING);
  });

  it("ranks stale above missing and the basis narrowing", () => {
    const coverage = foldLocPerDollarCoverage(
      coveredCounts({
        numeratorSessionCount: 4,
        coveredNumeratorSessionCount: 1,
        unrevisionedSessionCount: 3,
      }),
      wholeBasis({ costBasisExcludedUsd: 90 })
    );

    expect(coverage.state).toBe(STALE);
  });

  it("ranks missing above the basis narrowing", () => {
    const coverage = foldLocPerDollarCoverage(
      coveredCounts({
        numeratorSessionCount: 4,
        coveredNumeratorSessionCount: 1,
      }),
      wholeBasis({ costBasisExcludedUsd: 90 })
    );

    expect(coverage.state).toBe(MISSING);
  });
});

describe("foldLocPerDollarCoverage — populations exposed to telemetry (AC2)", () => {
  it("carries the numerator, denominator, excluded count, and both sides of the cost basis", () => {
    const coverage = foldLocPerDollarCoverage(
      coveredCounts({
        numeratorSessionCount: 7,
        coveredNumeratorSessionCount: 5,
      }),
      wholeBasis({
        denominatorSessionCount: 31,
        costBasisCoveredUsd: 12.5,
        costBasisExcludedUsd: 3.25,
      })
    );

    expect(coverage).toEqual({
      state: MISSING,
      numeratorSessionCount: 7,
      denominatorSessionCount: 31,
      excludedSessionCount: 2,
      costBasisCoveredUsd: 12.5,
      costBasisExcludedUsd: 3.25,
    });
  });

  it("never reports a negative excluded count when the denominator is wider than the numerator scope", () => {
    const coverage = foldLocPerDollarCoverage(
      coveredCounts({
        numeratorSessionCount: 2,
        coveredNumeratorSessionCount: 5,
      }),
      wholeBasis()
    );

    expect(coverage.excludedSessionCount).toBe(0);
  });
});
