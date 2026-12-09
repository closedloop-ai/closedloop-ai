import {
  DISPLAYED_SESSION_STATUS,
  type DisplayedSessionStatus,
  SESSION_STATUS,
  type SessionStatus,
} from "@repo/api/src/types/session-status";
import { describe, expect, it } from "vitest";
import { projectDisplayedSessionStatus } from "./session-status-projection";

const AWAITING = new Date("2026-05-20T17:05:00.000Z");
const ENDED = new Date("2026-05-20T17:10:00.000Z");

describe("projectDisplayedSessionStatus (FEA-4301)", () => {
  it("ISS-10364: no longer projects Waiting for an awaiting-input, non-ended, non-terminal row — it reads the raw active status", () => {
    expect(
      projectDisplayedSessionStatus({
        status: SESSION_STATUS.ACTIVE,
        awaitingInputSince: AWAITING,
        sessionEndedAt: null,
      })
    ).toBe(SESSION_STATUS.ACTIVE);
  });

  it("keeps the raw active status when the row is not awaiting input", () => {
    expect(
      projectDisplayedSessionStatus({
        status: SESSION_STATUS.ACTIVE,
        awaitingInputSince: null,
        sessionEndedAt: null,
      })
    ).toBe(SESSION_STATUS.ACTIVE);
  });

  it("does NOT project Waiting once the session has ended (mirrors the facet sessionEndedAt guard)", () => {
    expect(
      projectDisplayedSessionStatus({
        status: SESSION_STATUS.ACTIVE,
        awaitingInputSince: AWAITING,
        sessionEndedAt: ENDED,
      })
    ).toBe(SESSION_STATUS.ACTIVE);
  });

  it("does NOT project Waiting for a terminal status even with awaitingInputSince set", () => {
    for (const terminal of [SESSION_STATUS.INACTIVE, SESSION_STATUS.ERROR]) {
      expect(
        projectDisplayedSessionStatus({
          status: terminal,
          awaitingInputSince: AWAITING,
          sessionEndedAt: null,
        })
      ).toBe(terminal);
    }
  });
});

describe("projectDisplayedSessionStatus staleness + unknown folds (ISS-5366)", () => {
  const NOW = new Date("2026-05-20T17:00:00.000Z");
  const LONG_AGO = new Date("2026-05-15T17:00:00.000Z");
  const RECENT = new Date("2026-05-20T16:00:00.000Z");

  it("ISS-10364: no longer folds a long-silent active row to Stale — it stays Active", () => {
    expect(
      projectDisplayedSessionStatus(
        {
          status: SESSION_STATUS.ACTIVE,
          awaitingInputSince: null,
          sessionEndedAt: null,
          lastActivityAt: LONG_AGO,
          sessionStartedAt: LONG_AGO,
        },
        NOW
      )
    ).toBe(SESSION_STATUS.ACTIVE);
  });

  it("keeps a recently-active row Active", () => {
    expect(
      projectDisplayedSessionStatus(
        {
          status: SESSION_STATUS.ACTIVE,
          awaitingInputSince: null,
          sessionEndedAt: null,
          lastActivityAt: RECENT,
          sessionStartedAt: LONG_AGO,
        },
        NOW
      )
    ).toBe(SESSION_STATUS.ACTIVE);
  });

  it("ISS-10364: a null lastActivityAt with a long-ago sessionStartedAt still displays Active — the staleness fold that fed on this fallback is gone", () => {
    expect(
      projectDisplayedSessionStatus(
        {
          status: SESSION_STATUS.ACTIVE,
          awaitingInputSince: null,
          sessionEndedAt: null,
          lastActivityAt: null,
          sessionStartedAt: LONG_AGO,
        },
        NOW
      )
    ).toBe(SESSION_STATUS.ACTIVE);
  });

  it("does NOT fold to Stale when no timestamp is available at all", () => {
    expect(
      projectDisplayedSessionStatus(
        {
          status: SESSION_STATUS.ACTIVE,
          awaitingInputSince: null,
          sessionEndedAt: null,
          lastActivityAt: null,
          sessionStartedAt: null,
        },
        NOW
      )
    ).toBe(SESSION_STATUS.ACTIVE);
  });

  it("ISS-10364: a long-silent awaiting-input row now displays Active — both the Waiting projection and the staleness fold are gone", () => {
    expect(
      projectDisplayedSessionStatus(
        {
          status: SESSION_STATUS.ACTIVE,
          awaitingInputSince: LONG_AGO,
          sessionEndedAt: null,
          lastActivityAt: LONG_AGO,
          sessionStartedAt: LONG_AGO,
        },
        NOW
      )
    ).toBe(SESSION_STATUS.ACTIVE);
  });

  it("exempts terminal statuses from the staleness fold — age does not expire a reached conclusion", () => {
    for (const terminal of [SESSION_STATUS.INACTIVE, SESSION_STATUS.ERROR]) {
      expect(
        projectDisplayedSessionStatus(
          {
            status: terminal,
            awaitingInputSince: null,
            sessionEndedAt: LONG_AGO,
            lastActivityAt: LONG_AGO,
            sessionStartedAt: LONG_AGO,
          },
          NOW
        )
      ).toBe(terminal);
    }
  });

  it("ISS-10364: an unrecognized status now fails OPEN to Active, matching the version-skew compatibility path", () => {
    expect(
      projectDisplayedSessionStatus(
        {
          status: "some-future-status",
          awaitingInputSince: null,
          sessionEndedAt: null,
          lastActivityAt: RECENT,
          sessionStartedAt: RECENT,
        },
        NOW
      )
    ).toBe(SESSION_STATUS.ACTIVE);
  });

  it("is unchanged for callers that pass no staleness anchor (back-compat)", () => {
    expect(
      projectDisplayedSessionStatus({
        status: SESSION_STATUS.ACTIVE,
        awaitingInputSince: null,
        sessionEndedAt: null,
      })
    ).toBe(SESSION_STATUS.ACTIVE);
  });
});

describe("projectDisplayedSessionStatus — exhaustive lifecycle mapping", () => {
  const NOW = new Date("2026-05-20T17:00:00.000Z");

  it("maps EVERY lifecycle status to the exact status it displays", () => {
    const expected: Record<SessionStatus, DisplayedSessionStatus> = {
      [SESSION_STATUS.ACTIVE]: DISPLAYED_SESSION_STATUS.ACTIVE,
      [SESSION_STATUS.INACTIVE]: DISPLAYED_SESSION_STATUS.INACTIVE,
      [SESSION_STATUS.ERROR]: DISPLAYED_SESSION_STATUS.ERROR,
    };

    const projected = Object.fromEntries(
      Object.values(SESSION_STATUS).map((status) => [
        status,
        projectDisplayedSessionStatus(
          {
            status,
            awaitingInputSince: null,
            sessionEndedAt: null,
            lastActivityAt: NOW,
            sessionStartedAt: NOW,
          },
          NOW
        ),
      ])
    );
    expect(projected).toEqual(expected);
  });

  it("lands every lifecycle status on a value the displayed vocabulary declares", () => {
    const displayedVocabulary = new Set<string>(
      Object.values(DISPLAYED_SESSION_STATUS)
    );
    for (const status of Object.values(SESSION_STATUS)) {
      expect(
        displayedVocabulary.has(
          projectDisplayedSessionStatus(
            {
              status,
              awaitingInputSince: null,
              sessionEndedAt: null,
              lastActivityAt: NOW,
              sessionStartedAt: NOW,
            },
            NOW
          )
        )
      ).toBe(true);
    }
  });
});
