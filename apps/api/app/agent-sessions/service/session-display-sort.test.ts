import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { describe, expect, it } from "vitest";
import {
  resolveDisplayDurationMs,
  resolveOwnerSortKey,
  resolveRecordUpdatedAt,
} from "./session-display-sort";

const START = new Date("2026-05-20T17:00:00.000Z");
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;

const NOW_MS = new Date("2026-08-04T18:05:00.000Z").getTime();

type DurationCandidate = Parameters<typeof resolveDisplayDurationMs>[0];
type OwnerCandidate = Parameters<typeof resolveOwnerSortKey>[0];

const NON_WAITING_STATUS_FIELDS = {
  awaitingInputSince: null,
  artifact: { status: SESSION_STATUS.INACTIVE },
  endsWithError: null,
} satisfies Pick<
  DurationCandidate,
  "awaitingInputSince" | "artifact" | "endsWithError"
>;

function durationCandidate(durationMs: number): DurationCandidate {
  return {
    sessionStartedAt: START,
    lastActivityAt: new Date(),
    sessionEndedAt: new Date(START.getTime() + durationMs),
    ...NON_WAITING_STATUS_FIELDS,
  };
}

function unmeasurableCandidate(): DurationCandidate {
  return {
    sessionStartedAt: START,
    lastActivityAt: new Date(),
    sessionEndedAt: null,
    ...NON_WAITING_STATUS_FIELDS,
  };
}

function negativeSpanCandidate(): DurationCandidate {
  return {
    sessionStartedAt: START,
    lastActivityAt: new Date(),
    sessionEndedAt: new Date(START.getTime() - 5000),
    ...NON_WAITING_STATUS_FIELDS,
  };
}

function ownerCandidate(
  assignee: OwnerCandidate["artifact"]["assignee"]
): OwnerCandidate {
  return { artifact: { assignee } };
}
describe("resolveDisplayDurationMs (ISS-5131)", () => {
  it("measures a terminal session start -> endedAt, matching the rendered cell", () => {
    expect(
      resolveDisplayDurationMs(durationCandidate(2268 * 1000), NOW_MS)
    ).toBe(2268 * 1000);
  });

  it("ignores a lastActivityAt that runs past endedAt — the reported 5.5x inflation", () => {
    const trueSpanMs = 31 * HOUR_MS + 4 * MINUTE_MS;
    expect(
      resolveDisplayDurationMs(
        {
          sessionStartedAt: START,
          sessionEndedAt: new Date(START.getTime() + trueSpanMs),
          ...NON_WAITING_STATUS_FIELDS,
        },
        NOW_MS
      )
    ).toBe(trueSpanMs);
  });

  it("measures a RUNNING session against the clock it is handed", () => {
    expect(
      resolveDisplayDurationMs(
        {
          sessionStartedAt: START,
          sessionEndedAt: null,
          artifact: { status: SESSION_STATUS.ACTIVE },
        },
        START.getTime() + 90 * MINUTE_MS
      )
    ).toBe(90 * MINUTE_MS);
  });

  it("ignores a stale endedAt on a session that is still running", () => {
    expect(
      resolveDisplayDurationMs(
        {
          sessionStartedAt: START,
          sessionEndedAt: new Date(START.getTime() + 30 * MINUTE_MS),
          lastActivityAt: new Date(START.getTime() + 60 * MINUTE_MS),
          artifact: { status: SESSION_STATUS.ACTIVE },
        },
        START.getTime() + 90 * MINUTE_MS
      )
    ).toBe(90 * MINUTE_MS);
  });

  it("measures an ended row that stores active against the clock, same as any other active row", () => {
    expect(
      resolveDisplayDurationMs(
        {
          sessionStartedAt: START,
          sessionEndedAt: new Date(START.getTime() + 30 * MINUTE_MS),
          lastActivityAt: new Date(START.getTime() + 20 * MINUTE_MS),
          artifact: { status: SESSION_STATUS.ACTIVE },
        },
        START.getTime() + 90 * MINUTE_MS
      )
    ).toBe(90 * MINUTE_MS);
  });

  it("returns null for an ABSENT status with no end instant — Indeterminate never reaches the clock", () => {
    expect(
      resolveDisplayDurationMs(
        {
          sessionStartedAt: START,
          sessionEndedAt: null,
          artifact: { status: null },
        },
        NOW_MS
      )
    ).toBeNull();
  });

  it("ISS-10364: an unrecognized or display-only status with no end instant now measures RUNNING, not Indeterminate", () => {
    for (const status of ["some-future-status", "stale"]) {
      expect(
        resolveDisplayDurationMs(
          {
            sessionStartedAt: START,
            sessionEndedAt: null,
            artifact: { status },
          },
          NOW_MS
        )
      ).toBe(NOW_MS - START.getTime());
    }
  });

  it("returns null for the defensive missing-start case", () => {
    expect(
      resolveDisplayDurationMs(
        {
          sessionStartedAt: null,
          sessionEndedAt: null,
          ...NON_WAITING_STATUS_FIELDS,
        },
        NOW_MS
      )
    ).toBeNull();
  });

  it("returns null for a TERMINAL session with no end instant — the cell renders blank", () => {
    expect(
      resolveDisplayDurationMs(unmeasurableCandidate(), NOW_MS)
    ).toBeNull();
  });

  it("returns null for a zero-width span rather than a fabricated 0", () => {
    expect(
      resolveDisplayDurationMs(
        {
          sessionStartedAt: START,
          sessionEndedAt: START,
          ...NON_WAITING_STATUS_FIELDS,
        },
        NOW_MS
      )
    ).toBeNull();
  });

  it("returns null for a clock-skewed (end before start) span", () => {
    expect(
      resolveDisplayDurationMs(negativeSpanCandidate(), NOW_MS)
    ).toBeNull();
  });

  it("resolves a wholly ABSENT status by evidence — an omitted artifact stays Indeterminate", () => {
    const spanMs = 37 * MINUTE_MS;
    expect(
      resolveDisplayDurationMs(
        {
          sessionStartedAt: START,
          sessionEndedAt: new Date(START.getTime() + spanMs),
          artifact: null,
        },
        NOW_MS
      )
    ).toBe(spanMs);
  });

  it("ISS-10364: an unrecognized-but-present status now measures RUNNING, ignoring its own recorded end", () => {
    expect(
      resolveDisplayDurationMs(
        {
          sessionStartedAt: START,
          sessionEndedAt: new Date(START.getTime() + 37 * MINUTE_MS),
          artifact: { status: "some-future-status" },
        },
        NOW_MS
      )
    ).toBe(NOW_MS - START.getTime());
  });

  it("ISS-10364: the LEGACY completed/abandoned spellings now measure RUNNING too — they fail open like any other unrecognized status", () => {
    for (const status of ["completed", "abandoned"]) {
      expect(
        resolveDisplayDurationMs(
          {
            sessionStartedAt: START,
            sessionEndedAt: null,
            artifact: { status },
          },
          NOW_MS
        )
      ).toBe(NOW_MS - START.getTime());
    }
  });
});

describe("resolveOwnerSortKey (FEA-4300)", () => {
  it("uses the trimmed 'First Last' display name, lower-cased", () => {
    expect(
      resolveOwnerSortKey(
        ownerCandidate({
          firstName: "Ada",
          lastName: "Lovelace",
          email: "zzz@example.com",
        })
      )
    ).toBe("ada lovelace");
  });

  it("falls back to email when no name parts are set", () => {
    expect(
      resolveOwnerSortKey(
        ownerCandidate({
          firstName: null,
          lastName: null,
          email: "grace@example.com",
        })
      )
    ).toBe("grace@example.com");
  });

  it("is null when there is no owner", () => {
    expect(resolveOwnerSortKey(ownerCandidate(null))).toBeNull();
  });
});

describe("resolveRecordUpdatedAt (ISS-6005)", () => {
  const DETAIL_OLD = new Date("2026-05-01T00:00:00.000Z");
  const DETAIL_NEW = new Date("2026-06-01T00:00:00.000Z");
  const PARENT_NEWEST = new Date("2026-07-01T00:00:00.000Z");

  it("resolves the record clock as the MAX of the two @updatedAt columns", () => {
    expect(
      resolveRecordUpdatedAt({
        updatedAt: DETAIL_OLD,
        artifact: { updatedAt: PARENT_NEWEST },
      })
    ).toEqual(PARENT_NEWEST);
    expect(
      resolveRecordUpdatedAt({
        updatedAt: DETAIL_NEW,
        artifact: { updatedAt: DETAIL_OLD },
      })
    ).toEqual(DETAIL_NEW);
  });

  it("resolves to null when NEITHER column was selected", () => {
    expect(resolveRecordUpdatedAt({})).toBeNull();
    expect(resolveRecordUpdatedAt({ updatedAt: DETAIL_NEW })).toEqual(
      DETAIL_NEW
    );
    expect(
      resolveRecordUpdatedAt({ artifact: { updatedAt: PARENT_NEWEST } })
    ).toEqual(PARENT_NEWEST);
  });
});
