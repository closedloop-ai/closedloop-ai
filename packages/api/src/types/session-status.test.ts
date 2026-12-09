import { describe, expect, it } from "vitest";
import {
  DISPLAYED_SESSION_STATUS,
  isRecognizedSessionStatus,
  isSessionDisplayStale,
  normalizeDisplayedSessionStatus,
  normalizeSessionStatus,
  resolveDisplayedSessionStatus,
  resolveSessionDurationLifecycle,
  SESSION_STATUS,
  SessionDurationLifecycle,
  type SessionStatus,
  TERMINAL_SESSION_STATUSES,
} from "./session-status.ts";
import { SESSION_STATUS_LABELS } from "./session-status-display.ts";

describe("SESSION_STATUS", () => {
  it("is exactly the three lifecycle values a row may store", () => {
    expect(SESSION_STATUS).toEqual({
      ACTIVE: "active",
      INACTIVE: "inactive",
      ERROR: "error",
    });
  });

  it("equals the displayed vocabulary (ISS-10364 retired every read-time derivation)", () => {
    for (const [name, value] of Object.entries(SESSION_STATUS)) {
      expect(DISPLAYED_SESSION_STATUS).toHaveProperty(name, value);
    }
    expect(Object.keys(DISPLAYED_SESSION_STATUS).length).toBe(
      Object.keys(SESSION_STATUS).length
    );
  });
});

describe("DISPLAYED_SESSION_STATUS", () => {
  it("is exactly the lifecycle set, with no read-time derivation left", () => {
    expect(DISPLAYED_SESSION_STATUS).toEqual({
      ACTIVE: "active",
      INACTIVE: "inactive",
      ERROR: "error",
    });
  });

  it("derives SessionStatus from the const values", () => {
    const values: readonly SessionStatus[] = Object.values(SESSION_STATUS);
    expect(new Set(values).size).toBe(Object.keys(SESSION_STATUS).length);
  });

  it("labels every value, including the new INACTIVE state", () => {
    expect(SESSION_STATUS_LABELS[SESSION_STATUS.INACTIVE]).toBe("Inactive");
    for (const value of Object.values(SESSION_STATUS)) {
      expect(SESSION_STATUS_LABELS[value]).toBeTruthy();
    }
  });

  it("treats INACTIVE and ERROR as the only terminals", () => {
    expect(TERMINAL_SESSION_STATUSES.has(SESSION_STATUS.INACTIVE)).toBe(true);
    expect(TERMINAL_SESSION_STATUSES.has(SESSION_STATUS.ERROR)).toBe(true);
    expect(TERMINAL_SESSION_STATUSES.has("completed")).toBe(false);
    expect(TERMINAL_SESSION_STATUSES.has("abandoned")).toBe(false);
    expect(TERMINAL_SESSION_STATUSES.has(SESSION_STATUS.ACTIVE)).toBe(false);
  });
});

describe("normalizeSessionStatus (ISS-4586)", () => {
  it("passes the canonical values through unchanged", () => {
    expect(normalizeSessionStatus("active")).toBe(SESSION_STATUS.ACTIVE);
    expect(normalizeSessionStatus("inactive")).toBe(SESSION_STATUS.INACTIVE);
    expect(normalizeSessionStatus("error")).toBe(SESSION_STATUS.ERROR);
  });

  it("folds the display-only `waiting` into ACTIVE", () => {
    expect(normalizeSessionStatus("waiting")).toBe(SESSION_STATUS.ACTIVE);
  });

  it("no longer RECOGNIZES the retired `running`/`failed` aliases", () => {
    expect(isRecognizedSessionStatus("running")).toBe(false);
    expect(isRecognizedSessionStatus("failed")).toBe(false);
    expect(normalizeSessionStatus("running")).toBe(SESSION_STATUS.ACTIVE);
    expect(normalizeSessionStatus("failed")).toBe(SESSION_STATUS.ACTIVE);
  });

  it("treats an unknown / version-skewed value as ACTIVE (never invents a terminal outcome)", () => {
    expect(normalizeSessionStatus("bogus")).toBe(SESSION_STATUS.ACTIVE);
    expect(normalizeSessionStatus("some_future_state")).toBe(
      SESSION_STATUS.ACTIVE
    );
  });
});

describe("normalizeDisplayedSessionStatus (ISS-4586)", () => {
  it("ISS-10364: no longer preserves waiting — both folds agree on ACTIVE", () => {
    expect(normalizeDisplayedSessionStatus("waiting")).toBe(
      SESSION_STATUS.ACTIVE
    );
    expect(normalizeSessionStatus("waiting")).toBe(SESSION_STATUS.ACTIVE);
  });

  it("fails an unrecognized value open to active, the retired aliases included", () => {
    expect(normalizeDisplayedSessionStatus("bogus")).toBe(
      SESSION_STATUS.ACTIVE
    );
    expect(normalizeDisplayedSessionStatus("failed")).toBe(
      SESSION_STATUS.ACTIVE
    );
  });
});

describe("resolveDisplayedSessionStatus (ISS-10364)", () => {
  const NOW = new Date("2026-08-03T12:00:00.000Z");
  const FRESH = new Date("2026-08-03T11:00:00.000Z");
  const STALE_63H = new Date("2026-08-01T00:54:00.000Z");

  it("ISS-10364: an unrecognized status resolves to ACTIVE, not a version-skew word", () => {
    for (const status of ["some_future_state", "bogus", "completed"]) {
      expect(
        resolveDisplayedSessionStatus({
          status,
          lastActivityAt: FRESH,
          now: NOW,
        })
      ).toBe(SESSION_STATUS.ACTIVE);
    }
  });

  it("ISS-10364: an `active` session silent for 63 hours still resolves to ACTIVE", () => {
    expect(
      resolveDisplayedSessionStatus({
        status: SESSION_STATUS.ACTIVE,
        lastActivityAt: STALE_63H,
        now: NOW,
      })
    ).toBe(SESSION_STATUS.ACTIVE);
  });

  it("ISS-10364: an incoming `waiting` resolves to ACTIVE, the lifecycle state it denotes", () => {
    expect(
      resolveDisplayedSessionStatus({
        status: "waiting",
        lastActivityAt: STALE_63H,
        now: NOW,
      })
    ).toBe(SESSION_STATUS.ACTIVE);
  });

  it("leaves a genuinely-live session alone", () => {
    expect(
      resolveDisplayedSessionStatus({
        status: SESSION_STATUS.ACTIVE,
        lastActivityAt: FRESH,
        now: NOW,
      })
    ).toBe(SESSION_STATUS.ACTIVE);
  });

  it("returns a TERMINAL status unchanged, whatever its age", () => {
    for (const status of [SESSION_STATUS.INACTIVE, SESSION_STATUS.ERROR]) {
      expect(
        resolveDisplayedSessionStatus({
          status,
          lastActivityAt: STALE_63H,
          now: NOW,
        })
      ).toBe(status);
    }
  });

  it("resolves an inherited Object key as unrecognized rather than a prototype member", () => {
    for (const status of ["constructor", "__proto__", "toString"]) {
      expect(
        resolveDisplayedSessionStatus({
          status,
          lastActivityAt: FRESH,
          now: NOW,
        })
      ).toBe(SESSION_STATUS.ACTIVE);
    }
  });

  it("ISS-10364: reads NO timestamp, so the same status answers the same way with any of them", () => {
    const answers = [
      resolveDisplayedSessionStatus({ status: SESSION_STATUS.ACTIVE }),
      resolveDisplayedSessionStatus({
        status: SESSION_STATUS.ACTIVE,
        lastActivityAt: STALE_63H,
        startedAt: STALE_63H,
        now: NOW,
      }),
      resolveDisplayedSessionStatus({
        status: SESSION_STATUS.ACTIVE,
        lastActivityAt: "not-a-date",
        startedAt: null,
        now: NOW,
      }),
    ];
    expect(new Set(answers)).toEqual(new Set([SESSION_STATUS.ACTIVE]));
  });
});

describe("isSessionDisplayStale (ISS-4998)", () => {
  const NOW = new Date("2026-08-03T12:00:00.000Z");

  it("is exported so a surface can explain WHY a status reads Unknown", () => {
    expect(isSessionDisplayStale("2026-08-01T01:51:03.898Z", NOW)).toBe(true);
    expect(isSessionDisplayStale("2026-08-03T11:00:00.000Z", NOW)).toBe(false);
    expect(isSessionDisplayStale(null, NOW)).toBe(false);
  });

  it("does not treat an invalid timestamp as stale", () => {
    expect(isSessionDisplayStale("not-a-date", NOW)).toBe(false);
  });
});

describe("resolveSessionDurationLifecycle", () => {
  it("classifies an absent status as indeterminate", () => {
    expect(resolveSessionDurationLifecycle(undefined)).toBe(
      SessionDurationLifecycle.Indeterminate
    );
  });

  it("ISS-10364: classifies an unrecognized PRESENT status as Running, agreeing with its ACTIVE badge", () => {
    expect(resolveSessionDurationLifecycle("future_status")).toBe(
      SessionDurationLifecycle.Running
    );
  });

  it("folds canonical and legacy terminal statuses to ended", () => {
    for (const status of [
      SESSION_STATUS.INACTIVE,
      SESSION_STATUS.ERROR,
      "Error",
    ]) {
      expect(resolveSessionDurationLifecycle(status)).toBe(
        SessionDurationLifecycle.Ended
      );
    }
  });

  it("ISS-10364: classifies every retired spelling as Running, agreeing with its ACTIVE badge", () => {
    for (const status of ["running", "failed", "completed", "abandoned"]) {
      expect(resolveSessionDurationLifecycle(status)).toBe(
        SessionDurationLifecycle.Running
      );
    }
  });

  it("folds active and the waiting sub-state to running", () => {
    for (const status of [SESSION_STATUS.ACTIVE, "waiting"]) {
      expect(resolveSessionDurationLifecycle(status)).toBe(
        SessionDurationLifecycle.Running
      );
    }
  });
});

describe("ISS-5592: retired statuses are ordinary unrecognized values", () => {
  const retired = ["completed", "abandoned"];

  it("keeps them OUT of every vocabulary and label map", () => {
    for (const value of retired) {
      expect(Object.values(SESSION_STATUS)).not.toContain(value);
      expect(Object.values(DISPLAYED_SESSION_STATUS)).not.toContain(value);
      expect(TERMINAL_SESSION_STATUSES.has(value)).toBe(false);
      expect(Object.hasOwn(SESSION_STATUS_LABELS, value)).toBe(false);
    }
  });

  it("no longer folds them to INACTIVE — they fail open to ACTIVE", () => {
    for (const value of retired) {
      expect(normalizeSessionStatus(value)).toBe(SESSION_STATUS.ACTIVE);
      expect(normalizeDisplayedSessionStatus(value)).toBe(
        SESSION_STATUS.ACTIVE
      );
      expect(isRecognizedSessionStatus(value)).toBe(false);
    }
  });

  it("ISS-10364: classifies them Running for Duration, not Ended — they fail open to ACTIVE", () => {
    for (const value of retired) {
      expect(resolveSessionDurationLifecycle(value)).toBe(
        SessionDurationLifecycle.Running
      );
    }
  });
});

describe("normalizeSessionStatus as the cloud persist fold (ISS-5981)", () => {
  it("is TOTAL — every input lands on a lifecycle value", () => {
    const lifecycle = new Set<string>(Object.values(SESSION_STATUS));
    const inputs = [
      ...Object.values(DISPLAYED_SESSION_STATUS),
      "completed",
      "abandoned",
      "running",
      "failed",
      "brand-new-status",
      "",
      "constructor",
      "__proto__",
    ];
    for (const value of inputs) {
      expect(lifecycle.has(normalizeSessionStatus(value))).toBe(true);
    }
  });

  it("folds each recognized spelling to what it MEANS", () => {
    expect(normalizeSessionStatus("waiting")).toBe(SESSION_STATUS.ACTIVE);
    expect(normalizeSessionStatus(SESSION_STATUS.ERROR)).toBe(
      SESSION_STATUS.ERROR
    );
  });

  it("fails an UNRECOGNIZED value open to ACTIVE rather than storing it", () => {
    expect(normalizeSessionStatus("brand-new-status")).toBe(
      SESSION_STATUS.ACTIVE
    );
  });

  it("does not resolve inherited object keys", () => {
    expect(normalizeSessionStatus("constructor")).toBe(SESSION_STATUS.ACTIVE);
    expect(normalizeSessionStatus("__proto__")).toBe(SESSION_STATUS.ACTIVE);
  });
});
