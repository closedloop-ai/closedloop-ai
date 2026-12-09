import assert from "node:assert/strict";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { describe, it } from "vitest";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import {
  compareOwnerName,
  sessionDurationMs,
  sortSyncedSessions,
} from "../src/main/session/session-working-set-sort.js";
import { sessionSortQuery } from "./helpers/session-sort-query.js";

const START = "2026-05-20T17:00:00.000Z";

function session(overrides: Partial<SyncedAgentSession>): SyncedAgentSession {
  return {
    startedAt: START,
    ...overrides,
  } as SyncedAgentSession;
}

describe("compareOwnerName (FEA-4300/FEA-4330 desktop-cloud parity)", () => {
  it("orders resolved names ascending, negated for descending", () => {
    assert.ok(compareOwnerName("ada lovelace", "zed young", "asc") < 0);
    assert.ok(compareOwnerName("ada lovelace", "zed young", "desc") > 0);
  });

  it("keeps a null owner LAST in BOTH directions (nulls-last, matching the cloud)", () => {
    assert.ok(compareOwnerName(null, "ada", "asc") > 0);
    assert.ok(compareOwnerName(null, "ada", "desc") > 0);
    assert.ok(compareOwnerName("ada", null, "asc") < 0);
    assert.ok(compareOwnerName("ada", null, "desc") < 0);
    assert.equal(compareOwnerName(null, null, "asc"), 0);
  });
});

describe("sessionDurationMs (ISS-5131 desktop-cloud parity)", () => {
  const HOUR_MS = 3_600_000;

  it("measures a terminal session startedAt -> endedAt", () => {
    assert.equal(
      sessionDurationMs(
        session({
          status: SESSION_STATUS.INACTIVE,
          startedAt: START,
          endedAt: new Date(new Date(START).getTime() + 5000).toISOString(),
        })
      ),
      5000
    );
  });

  it("ignores a lastActivityAt that runs past endedAt, and the collector wallClock", () => {
    assert.equal(
      sessionDurationMs(
        session({
          status: SESSION_STATUS.INACTIVE,
          startedAt: START,
          endedAt: new Date(new Date(START).getTime() + HOUR_MS).toISOString(),
          lastActivityAt: new Date(
            new Date(START).getTime() + 170 * HOUR_MS
          ).toISOString(),
          wallClock: "170h 30m",
        })
      ),
      HOUR_MS
    );
  });

  it("measures a RUNNING session against the clock it is handed", () => {
    assert.equal(
      sessionDurationMs(
        session({
          status: SESSION_STATUS.ACTIVE,
          startedAt: START,
          endedAt: null,
        }),
        new Date(START).getTime() + 90 * 60_000
      ),
      90 * 60_000
    );
  });

  it("keeps the comparator and the cell on one terminal definition (whitlockk, #4409)", () => {
    assert.equal(
      sessionDurationMs(
        session({ status: "error", startedAt: START, endedAt: null }),
        new Date(START).getTime() + 90 * 60_000
      ),
      null
    );
    assert.equal(
      sessionDurationMs(
        session({
          status: SESSION_STATUS.ERROR,
          startedAt: START,
          endedAt: null,
        }),
        new Date(START).getTime() + 90 * 60_000
      ),
      null
    );
    assert.equal(
      sessionDurationMs(
        session({
          status: SESSION_STATUS.ACTIVE,
          startedAt: START,
          endedAt: null,
        }),
        new Date(START).getTime() + 90 * 60_000
      ),
      90 * 60_000
    );
  });

  it("keeps timing an unrecognized or display-only status against the clock it is handed (ISS-10364)", () => {
    for (const status of ["some-future-status", "stale"]) {
      assert.equal(
        sessionDurationMs(
          session({ status, startedAt: START, endedAt: null }),
          new Date(START).getTime() + 90 * 60_000
        ),
        90 * 60_000
      );
    }
  });

  it("returns null for a clock-skew (end before start) span, matching the blank cell", () => {
    assert.equal(
      sessionDurationMs(
        session({
          status: SESSION_STATUS.INACTIVE,
          startedAt: START,
          endedAt: new Date(new Date(START).getTime() - 5000).toISOString(),
        })
      ),
      null
    );
  });

  it("returns null for a TERMINAL session with no end instant", () => {
    assert.equal(
      sessionDurationMs(
        session({
          status: SESSION_STATUS.INACTIVE,
          startedAt: START,
          endedAt: null,
          lastActivityAt: null,
        })
      ),
      null
    );
  });

  it("keeps the LEGACY terminal statuses timing against the clock too (ISS-10364)", () => {
    for (const status of ["completed", "abandoned"]) {
      assert.equal(
        sessionDurationMs(
          session({ status, startedAt: START, endedAt: null }),
          new Date(START).getTime() + 90 * 60_000
        ),
        90 * 60_000
      );
    }
  });

  it("no longer bounds an unrecognized status by its recorded end (ISS-10364)", () => {
    assert.equal(
      sessionDurationMs(
        session({
          status: "some-future-status",
          startedAt: START,
          endedAt: new Date(new Date(START).getTime() + 5000).toISOString(),
        }),
        new Date(START).getTime() + 90 * 60_000
      ),
      90 * 60_000
    );
  });
});

function sortStatusIds(
  sessions: SyncedAgentSession[],
  dir: "asc" | "desc"
): string[] {
  return sortSyncedSessions(sessions, sessionSortQuery("status", dir)).map(
    (s) => s.externalSessionId
  );
}

describe("sortSyncedSessions status column (ISS-13971)", () => {
  it("orders by visible label: error < inactive < active ascending, reversed descending", () => {
    const sessions = [
      session({ externalSessionId: "c", status: SESSION_STATUS.INACTIVE }),
      session({ externalSessionId: "a", status: SESSION_STATUS.ACTIVE }),
      session({ externalSessionId: "b", status: SESSION_STATUS.ERROR }),
    ];
    assert.deepEqual(sortStatusIds(sessions, "asc"), ["b", "c", "a"]);
    assert.deepEqual(sortStatusIds(sessions, "desc"), ["a", "c", "b"]);
  });

  it("breaks a tie on identity, descending in BOTH directions", () => {
    const sessions = [
      session({ externalSessionId: "a1", status: SESSION_STATUS.ACTIVE }),
      session({ externalSessionId: "a2", status: SESSION_STATUS.ACTIVE }),
      session({ externalSessionId: "i", status: SESSION_STATUS.INACTIVE }),
    ];
    assert.deepEqual(sortStatusIds(sessions, "asc"), ["i", "a2", "a1"]);
    assert.deepEqual(sortStatusIds(sessions, "desc"), ["a2", "a1", "i"]);
  });

  it("sorts a value the pill folds to Active with the Active rows", () => {
    const sessions = [
      session({
        externalSessionId: "inactive",
        status: SESSION_STATUS.INACTIVE,
      }),
      session({ externalSessionId: "waiting-literal", status: "waiting" }),
      session({ externalSessionId: "future", status: "some-future-status" }),
      session({ externalSessionId: "active", status: SESSION_STATUS.ACTIVE }),
    ];
    assert.deepEqual(sortStatusIds(sessions, "asc"), [
      "inactive",
      "waiting-literal",
      "future",
      "active",
    ]);
  });
});
