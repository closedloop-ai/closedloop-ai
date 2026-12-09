import { SpendOutcome } from "@closedloop-ai/loops-api/insights";
import { LossClass } from "@repo/api/src/types/session-analytics";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { describe, expect, it } from "vitest";
import {
  type AnalyticsSessionSignals,
  isLostSession,
  isRecoverableWasteBasis,
  lossClassOf,
  outcomeOf,
  TERMINAL_ANALYTICS_SESSION_STATUSES,
} from "./session-analytics-classify";

const STATUSES: readonly (string | null)[] = [
  SESSION_STATUS.INACTIVE,
  SESSION_STATUS.ERROR,
  SESSION_STATUS.ACTIVE,
  "stale",
  null,
];
const ENDS_WITH_ERROR: readonly (boolean | null)[] = [true, false, null];
const BOOLEANS: readonly boolean[] = [true, false];
const WALL_CLOCK_MINUTES: readonly number[] = [0, 42];

function buildExhaustivePopulation(): AnalyticsSessionSignals[] {
  const population: AnalyticsSessionSignals[] = [];
  for (const endsWithError of ENDS_WITH_ERROR) {
    for (const hasFailureThrottle of BOOLEANS) {
      for (const producedArtifact of BOOLEANS) {
        for (const status of STATUSES) {
          for (const wallClockMinutes of WALL_CLOCK_MINUTES) {
            population.push({
              endsWithError,
              hasFailureThrottle,
              producedArtifact,
              status,
              wallClockMinutes,
            });
          }
        }
      }
    }
  }
  return population;
}

const POPULATION = buildExhaustivePopulation();

function idOf(signals: AnalyticsSessionSignals): string {
  return [
    String(signals.endsWithError),
    String(signals.hasFailureThrottle),
    String(signals.producedArtifact),
    String(signals.status),
    String(signals.wallClockMinutes),
  ].join("|");
}

function idsWhere(
  predicate: (signals: AnalyticsSessionSignals) => boolean
): Set<string> {
  return new Set(POPULATION.filter(predicate).map(idOf));
}

function isTerminal(signals: AnalyticsSessionSignals): boolean {
  return (
    signals.status === null ||
    TERMINAL_ANALYTICS_SESSION_STATUSES.includes(signals.status)
  );
}

describe("one definition of failure across both analytics surfaces", () => {
  it("keys failure on endsWithError once the run has actually ended", () => {
    const erroredIds = idsWhere(
      (signals) => outcomeOf(signals) === SpendOutcome.Errored
    );
    const endsWithErrorIds = idsWhere(
      (signals) => signals.endsWithError === true && isTerminal(signals)
    );
    expect(erroredIds).toEqual(endsWithErrorIds);
  });

  it("never folds an unrecorded or still-running outcome into clean or errored", () => {
    const unknown = POPULATION.filter(
      (signals) => outcomeOf(signals) === SpendOutcome.Unknown
    );
    expect(unknown.length).toBeGreaterThan(0);
    for (const signals of unknown) {
      expect(signals.endsWithError === null || !isTerminal(signals)).toBe(true);
    }
  });

  it("never grades a run that has not ended as clean or errored", () => {
    const live = POPULATION.filter((signals) => !isTerminal(signals));
    expect(live.length).toBeGreaterThan(0);
    for (const signals of live) {
      expect(outcomeOf(signals)).toBe(SpendOutcome.Unknown);
    }
    expect(
      outcomeOf({
        endsWithError: false,
        producedArtifact: false,
        status: SESSION_STATUS.ACTIVE,
        wallClockMinutes: 180,
      })
    ).toBe(SpendOutcome.Unknown);
  });

  it("selects the identical set of failed sessions on the wall-clock side and the cost side", () => {
    const lostWorkFailures = idsWhere((signals) => {
      const lossClass = lossClassOf(signals);
      return (
        lossClass === LossClass.Actionable || lossClass === LossClass.Systemic
      );
    });
    const tokenOpsFailures = idsWhere((signals) =>
      isRecoverableWasteBasis(signals)
    );
    expect(lostWorkFailures.size).toBeGreaterThan(0);
    expect(lostWorkFailures).toEqual(tokenOpsFailures);
  });

  it("maps the unattributed loss class one-to-one onto outcome-unknown lost spend", () => {
    const unattributedIds = idsWhere(
      (signals) => lossClassOf(signals) === LossClass.Unattributed
    );
    const unknownLostIds = idsWhere(
      (signals) =>
        outcomeOf(signals) === SpendOutcome.Unknown && isLostSession(signals)
    );
    expect(unattributedIds.size).toBeGreaterThan(0);
    expect(unattributedIds).toEqual(unknownLostIds);
  });

  it("never grades a clean-outcome session as lost work", () => {
    for (const signals of POPULATION) {
      if (outcomeOf(signals) === SpendOutcome.Clean) {
        expect(isLostSession(signals)).toBe(false);
        expect(lossClassOf(signals)).toBeNull();
      }
    }
  });

  it("assigns every lost session exactly one loss class", () => {
    for (const signals of POPULATION) {
      const lossClass = lossClassOf(signals);
      expect(lossClass === null).toBe(!isLostSession(signals));
    }
  });

  it("never grades a session that consumed no wall-clock as lost", () => {
    for (const signals of POPULATION) {
      if (signals.wallClockMinutes === 0) {
        expect(isLostSession(signals)).toBe(false);
      }
    }
  });

  it("attributes a throttled failure to the platform and an unthrottled one to the run", () => {
    const systemic = POPULATION.filter(
      (signals) => lossClassOf(signals) === LossClass.Systemic
    );
    expect(systemic.length).toBeGreaterThan(0);
    for (const signals of systemic) {
      expect(signals.hasFailureThrottle).toBe(true);
      expect(signals.endsWithError).toBe(true);
    }
    const actionable = POPULATION.filter(
      (signals) => lossClassOf(signals) === LossClass.Actionable
    );
    expect(actionable.length).toBeGreaterThan(0);
    for (const signals of actionable) {
      expect(signals.hasFailureThrottle).toBe(false);
      expect(signals.endsWithError).toBe(true);
    }
  });
});
