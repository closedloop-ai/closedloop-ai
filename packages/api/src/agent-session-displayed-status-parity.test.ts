import { describe, expect, it } from "vitest";
import {
  DISPLAYED_STATUS_PARITY_CASES,
  type DisplayedStatusParityCase,
} from "./agent-session-displayed-status-parity.test-fixtures.ts";
import {
  isRecognizedSessionStatus,
  SESSION_STATUS,
  type SessionStatus,
} from "./types/session-status.ts";

describe("DISPLAYED_STATUS_PARITY_CASES (ISS-7102)", () => {
  it("carries at least one case for every status a Sessions row can DISPLAY", () => {
    const casesByDisplayedStatus: Record<
      SessionStatus,
      DisplayedStatusParityCase[]
    > = {
      [SESSION_STATUS.ACTIVE]: [],
      [SESSION_STATUS.INACTIVE]: [],
      [SESSION_STATUS.ERROR]: [],
    };

    for (const parityCase of DISPLAYED_STATUS_PARITY_CASES) {
      casesByDisplayedStatus[parityCase.displayedStatus].push(parityCase);
    }

    const uncovered = Object.entries(casesByDisplayedStatus)
      .filter(([, cases]) => cases.length === 0)
      .map(([displayedStatus]) => displayedStatus);
    expect(uncovered).toEqual([]);
  });

  it("carries a case that STORES and DISPLAYS each status a Sessions row can store", () => {
    const storableStatuses: Record<SessionStatus, true> = {
      [SESSION_STATUS.ACTIVE]: true,
      [SESSION_STATUS.INACTIVE]: true,
      [SESSION_STATUS.ERROR]: true,
    };

    const uncovered = Object.keys(storableStatuses).filter(
      (storedStatus) =>
        !DISPLAYED_STATUS_PARITY_CASES.some(
          (parityCase) =>
            parityCase.rawStatus === storedStatus &&
            parityCase.displayedStatus === storedStatus
        )
    );
    expect(uncovered).toEqual([]);

    const unrecognized = DISPLAYED_STATUS_PARITY_CASES.filter(
      (parityCase) => !isRecognizedSessionStatus(parityCase.rawStatus)
    );
    expect(unrecognized.length).toBeGreaterThan(0);
  });

  for (const parityCase of DISPLAYED_STATUS_PARITY_CASES) {
    it(`claims the row for exactly the facet its stored status names: ${parityCase.name}`, () => {
      expect({
        matchedByActiveFacet: parityCase.matchedByActiveFacet,
        matchedByInactiveFacet: parityCase.matchedByInactiveFacet,
        matchedByErrorFacet: parityCase.matchedByErrorFacet,
      }).toEqual({
        matchedByActiveFacet: parityCase.rawStatus === SESSION_STATUS.ACTIVE,
        matchedByInactiveFacet:
          parityCase.rawStatus === SESSION_STATUS.INACTIVE,
        matchedByErrorFacet: parityCase.rawStatus === SESSION_STATUS.ERROR,
      });
    });

    it(`is reachable by a facet exactly when one still exists for it: ${parityCase.name}`, () => {
      expect(
        parityCase.matchedByActiveFacet ||
          parityCase.matchedByInactiveFacet ||
          parityCase.matchedByErrorFacet ||
          parityCase.matchedByRawStatusFacet
      ).toBe(!UNGATHERABLE_CASE_NAMES.has(parityCase.name));
    });
  }

  it("answers the facet named by a stored status identically in both columns", () => {
    const facetColumn: Record<
      SessionStatus,
      "matchedByActiveFacet" | "matchedByInactiveFacet" | "matchedByErrorFacet"
    > = {
      [SESSION_STATUS.ACTIVE]: "matchedByActiveFacet",
      [SESSION_STATUS.INACTIVE]: "matchedByInactiveFacet",
      [SESSION_STATUS.ERROR]: "matchedByErrorFacet",
    };

    expect(
      DISPLAYED_STATUS_PARITY_CASES.filter((parityCase) => {
        const column = facetColumn[parityCase.rawStatus as SessionStatus];
        return (
          column !== undefined &&
          parityCase[column] !== parityCase.matchedByRawStatusFacet
        );
      }).map((parityCase) => parityCase.name)
    ).toEqual([]);
  });

  it("spends every name in the ungatherable list on a case that exists", () => {
    const tableNames = new Set(
      DISPLAYED_STATUS_PARITY_CASES.map((parityCase) => parityCase.name)
    );
    expect(
      [...UNGATHERABLE_CASE_NAMES].filter((name) => !tableNames.has(name))
    ).toEqual([]);
  });

  it("returns a row whose stored status IS its displayed status from that status's own filter", () => {
    const selfNamed = DISPLAYED_STATUS_PARITY_CASES.filter(
      (parityCase) => parityCase.rawStatus === parityCase.displayedStatus
    );

    expect(selfNamed.length).toBeGreaterThan(0);
    expect(
      selfNamed
        .filter((parityCase) => !parityCase.matchedByRawStatusFacet)
        .map((parityCase) => parityCase.name)
    ).toEqual([]);
  });
});

const UNGATHERABLE_CASE_NAMES: ReadonlySet<string> = new Set([
  "an unrecognized status that is awaiting input displays Waiting and is NOT double-counted under Unknown",
  "a `stale` row awaiting input displays Waiting and is NOT double-counted under Stale",
  "a row persisted with the literal `unknown` status while awaiting input displays Waiting and is NOT double-counted under Unknown",
]);
