import assert from "node:assert/strict";
import { UNRECOGNIZED_SESSION_STATUS } from "@repo/api/src/agent-session-displayed-status-parity.test-fixtures";
import {
  DURATION_SORT_PARITY_CASES,
  type DurationSortParityCase,
  expectedDurationSortIds,
} from "@repo/api/src/session-duration-sort-parity.test-fixtures";
import {
  resolveDisplayedSessionStatus,
  SESSION_STATUS,
} from "@repo/api/src/types/session-status";
import { afterEach, beforeEach, describe, it } from "vitest";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import {
  sessionDurationMs,
  sortSyncedSessions,
} from "../src/main/session/session-working-set-sort.js";
import { mapListItem } from "../src/main/session/shared-agent-sessions-api.js";
import { sessionSortQuery } from "./helpers/session-sort-query.js";
import { nodeTestTimers } from "./support/node-test-fake-timers.js";

const NOW_MS = Date.parse("2026-03-05T12:00:00.000Z");

function syncedSession(
  testCase: DurationSortParityCase,
  status: string
): SyncedAgentSession {
  const startedAt = new Date(NOW_MS - testCase.startedBeforeMs);
  return {
    externalSessionId: testCase.id,
    status,
    startedAt: startedAt.toISOString(),
    lastActivityAt: new Date(NOW_MS - testCase.silentForMs).toISOString(),
    endedAt:
      testCase.endedAfterStartMs === null
        ? null
        : new Date(
            startedAt.getTime() + testCase.endedAfterStartMs
          ).toISOString(),
    awaitingInputSince:
      testCase.awaitingInputSinceBeforeMs === null
        ? null
        : new Date(NOW_MS - testCase.awaitingInputSinceBeforeMs).toISOString(),
    tokenUsageByModel: [],
  } as unknown as SyncedAgentSession;
}

const MALFORMED_ACTIVITY_ID = "d-malformed-activity";

function malformedActivitySession(): SyncedAgentSession {
  return {
    externalSessionId: MALFORMED_ACTIVITY_ID,
    status: SESSION_STATUS.ACTIVE,
    startedAt: new Date(NOW_MS - 2 * 3_600_000).toISOString(),
    lastActivityAt: "not-a-timestamp",
    endedAt: null,
    awaitingInputSince: null,
    updatedAt: new Date(NOW_MS).toISOString(),
    agents: [],
    events: [],
    prs: [],
    tokenUsageByModel: [],
  } as unknown as SyncedAgentSession;
}

function tiebreakByIncomingOrder(
  a: DurationSortParityCase,
  b: DurationSortParityCase
): number {
  return (
    DURATION_SORT_PARITY_CASES.indexOf(a) -
    DURATION_SORT_PARITY_CASES.indexOf(b)
  );
}

function sortedIds(dir: "asc" | "desc"): string[] {
  const sessions = DURATION_SORT_PARITY_CASES.map((testCase) =>
    syncedSession(testCase, testCase.rawStatus)
  );
  return sortSyncedSessions(sessions, sessionSortQuery("duration", dir)).map(
    (session) => session.externalSessionId
  );
}

describe("desktop Duration sort keys on the DISPLAYED status (ISS-6270)", () => {
  beforeEach(() => {
    nodeTestTimers.enable(["Date"], { now: NOW_MS });
  });

  afterEach(() => {
    nodeTestTimers.reset();
  });

  it("descending: no row whose Duration cell is BLANK outranks a measured span", () => {
    assert.deepEqual(
      sortedIds("desc"),
      expectedDurationSortIds("desc", tiebreakByIncomingOrder)
    );
  });

  it("ascending: blanks still collect LAST (FEA-4330), they do not lead the page", () => {
    assert.deepEqual(
      sortedIds("asc"),
      expectedDurationSortIds("asc", tiebreakByIncomingOrder)
    );
  });

  it("keeps the long-silent row timing WITH the measured rows, not blanked below them (ISS-10364)", () => {
    const order = sortedIds("desc");
    const stalePosition = order.indexOf("d-stale-40h");
    for (const measured of DURATION_SORT_PARITY_CASES.filter(
      (c) => c.displayedSpanMs !== null && c.id !== "d-stale-40h"
    )) {
      assert.ok(
        stalePosition <= order.indexOf(measured.id),
        `stale row was unexpectedly outranked by ${measured.id}`
      );
    }
  });

  it("keys every case to the span its Duration cell renders", () => {
    for (const testCase of DURATION_SORT_PARITY_CASES) {
      assert.equal(
        sessionDurationMs(syncedSession(testCase, testCase.rawStatus), NOW_MS),
        testCase.displayedSpanMs,
        `${testCase.id} key disagreed with the rendered cell`
      );
    }
  });

  it("keys the DEFAULT clock path to that same span, not only the injected one", () => {
    for (const testCase of DURATION_SORT_PARITY_CASES) {
      assert.equal(
        sessionDurationMs(syncedSession(testCase, testCase.rawStatus)),
        testCase.displayedSpanMs,
        `${testCase.id} default-clock key disagreed with the rendered cell`
      );
    }
  });

  it("measures the staleness fold against the INJECTED clock", () => {
    const pinned = new Date(NOW_MS - 10 * 24 * 3_600_000);
    const liveAtPinned = {
      externalSessionId: "clock-probe",
      status: SESSION_STATUS.ACTIVE,
      startedAt: new Date(pinned.getTime() - 2 * 3_600_000).toISOString(),
      lastActivityAt: pinned.toISOString(),
      endedAt: null,
      awaitingInputSince: null,
      tokenUsageByModel: [],
    } as unknown as SyncedAgentSession;

    assert.equal(
      sessionDurationMs(liveAtPinned, pinned.getTime()),
      2 * 3_600_000
    );
  });

  it("keeps the awaiting-input row in the shared oracle, still timing", () => {
    const awaiting = DURATION_SORT_PARITY_CASES.find(
      (c) => c.id === "d-awaiting-40h"
    );
    assert.ok(
      awaiting,
      "the projection-variant population must still be in the shared oracle"
    );
    assert.notEqual(
      awaiting.awaitingInputSinceBeforeMs,
      null,
      "that case must actually carry awaiting-input evidence"
    );
    assert.notEqual(
      awaiting.displayedSpanMs,
      null,
      "and must render a measured span, or the projection cannot move its key"
    );
    assert.equal(
      sessionDurationMs(syncedSession(awaiting, awaiting.rawStatus), NOW_MS),
      awaiting.displayedSpanMs,
      "the awaiting-input row keeps timing rather than folding to a blank"
    );
  });

  it("keys a MALFORMED lastActivityAt to the running span its served row now displays (ISS-10364)", () => {
    const malformed = malformedActivitySession();
    const served = mapListItem(malformed);
    assert.equal(
      served.lastActivityAt.getTime(),
      0,
      "the producer serves the malformed timestamp as the epoch"
    );
    assert.equal(
      resolveDisplayedSessionStatus({
        status: served.status,
        lastActivityAt: served.lastActivityAt,
        startedAt: served.startedAt,
        now: new Date(NOW_MS),
      }),
      SESSION_STATUS.ACTIVE,
      "the served row DISPLAYS active regardless of the malformed activity timestamp"
    );
    assert.equal(
      sessionDurationMs(malformed, NOW_MS),
      2 * 3_600_000,
      "the sort key keeps timing from the start; the malformed timestamp no longer blanks it"
    );
  });

  it("keys an UNRECOGNIZED status to the running span its served row now displays (ISS-10364)", () => {
    const session = {
      externalSessionId: "d-unknown-40h",
      status: UNRECOGNIZED_SESSION_STATUS,
      startedAt: new Date(NOW_MS - 40 * 3_600_000).toISOString(),
      lastActivityAt: new Date(NOW_MS - 30 * 3_600_000).toISOString(),
      endedAt: null,
      awaitingInputSince: null,
      updatedAt: new Date(NOW_MS).toISOString(),
      agents: [],
      events: [],
      prs: [],
      tokenUsageByModel: [],
    } as unknown as SyncedAgentSession;

    const served = mapListItem(session);
    assert.equal(
      served.rawStatus,
      UNRECOGNIZED_SESSION_STATUS,
      "the producer preserves the raw lifecycle evidence beside its display fold"
    );
    assert.equal(
      resolveDisplayedSessionStatus({
        status: served.status,
        lastActivityAt: served.lastActivityAt,
        startedAt: served.startedAt,
        now: new Date(NOW_MS),
      }),
      SESSION_STATUS.ACTIVE,
      "the served row DISPLAYS active, folding open like any other unrecognized spelling"
    );
    assert.equal(
      sessionDurationMs(session, NOW_MS),
      40 * 3_600_000,
      "the sort key keeps timing from the start rather than blanking"
    );
  });

  it("keeps the MALFORMED-lastActivityAt row from collecting with a genuinely blank one (ISS-10364)", () => {
    const malformed = malformedActivitySession();
    const blank = DURATION_SORT_PARITY_CASES.find(
      (c) => c.id === "d-terminal-no-end"
    );
    assert.equal(
      blank?.displayedSpanMs,
      null,
      "the oracle control for this case must still be genuinely blank"
    );
    const sessions = [malformed, syncedSession(blank!, blank!.rawStatus)];

    for (const dir of ["desc", "asc"] as const) {
      const order = sortSyncedSessions(
        sessions,
        sessionSortQuery("duration", dir)
      ).map((session) => session.externalSessionId);
      assert.ok(
        order.indexOf(MALFORMED_ACTIVITY_ID) < order.indexOf(blank!.id),
        `${dir}: the malformed row collected with the genuinely blank one`
      );
    }
  });

  it("still measures a live run; a row served the legacy `stale` spelling now times unbounded (ISS-10364)", () => {
    const live = DURATION_SORT_PARITY_CASES.find(
      (c) => c.id === "d-running-2h"
    );
    assert.equal(live?.rawStatus, SESSION_STATUS.ACTIVE);
    assert.equal(
      sessionDurationMs(syncedSession(live!, live!.rawStatus), NOW_MS),
      live?.displayedSpanMs
    );

    const staleEnded = DURATION_SORT_PARITY_CASES.find(
      (c) => c.id === "d-stale-ended-1h"
    );
    assert.equal(
      sessionDurationMs(syncedSession(staleEnded!, "stale"), NOW_MS),
      staleEnded?.startedBeforeMs,
      "a row served the legacy `stale` spelling times unbounded against now, not its own recorded end"
    );
  });
});
