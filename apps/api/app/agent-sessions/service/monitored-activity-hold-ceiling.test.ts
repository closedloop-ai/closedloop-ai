import { MonitoredTargetDisposition } from "@repo/api/src/types/monitored-activity-target";
import { log } from "@repo/observability/log";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  candidate,
  heldDelivery,
  PAST_CEILING,
  SESSION_ARTIFACT_ID,
  unresolvableTx,
  WITHIN_CEILING,
} from "@/__tests__/support/agent-sessions/monitored-activity-hold-ceiling.test-fixtures";
import {
  branchRef,
  EVENT,
  LONG_STANDING_HOLD_START,
  ORGANIZATION_ID,
  persistenceTx,
  pullRequestRef,
} from "@/__tests__/support/agent-sessions/monitored-session-activity.test-fixtures";
import {
  isRetainedMonitoredActivityRowsQuery,
  retainedRowsQueryTargets,
} from "@/__tests__/support/agent-sessions/retained-monitored-activity-rows.test-fixtures";
import {
  collectExpiredMonitoredActivityHolds,
  MONITORED_ACTIVITY_HOLD_CEILING_MS,
  recordMonitoredActivityHoldStart,
  reportAbandonedMonitoredActivityHolds,
  resetAbandonedMonitoredActivityHoldThrottle,
} from "./monitored-activity-hold-ceiling";
import { persistMonitoredSessionActivity } from "./monitored-session-activity";
import { MonitoredActivityOutcome } from "./monitored-session-activity-persistence";
import { monitoredActivityCandidateIdentity } from "./monitored-session-activity-shared";

describe("monitored-activity hold ceiling (ISS-11427)", () => {
  it("keeps holding a retry-owned target inside the ceiling", async () => {
    const { tx, retained } = unresolvableTx();

    const result = await persistMonitoredSessionActivity(
      tx as never,
      heldDelivery(WITHIN_CEILING)
    );

    expect(result.retryRequired).toBe(true);
    expect(
      result.outcomeCounts[MonitoredActivityOutcome.TargetRetryRequired]
    ).toBe(1);
    expect(
      result.outcomeCounts[MonitoredActivityOutcome.TargetHoldExpired]
    ).toBe(0);
    expect(retained()).toHaveLength(0);
  });

  it("resolves the hold past the ceiling, files the evidence, and acknowledges the session", async () => {
    const { tx, retained } = unresolvableTx();

    const result = await persistMonitoredSessionActivity(
      tx as never,
      heldDelivery(PAST_CEILING)
    );

    expect(result.retryRequired).toBe(false);
    expect(retained()).toHaveLength(1);
    expect(retained()[0].after.disposition).toBe(
      MonitoredTargetDisposition.HoldExpired
    );
    expect(
      result.outcomeCounts[MonitoredActivityOutcome.TargetHoldExpired]
    ).toBe(1);
    expect(
      result.outcomeCounts[MonitoredActivityOutcome.TargetRetryRequired]
    ).toBe(0);
    expect(
      result.outcomeCounts[MonitoredActivityOutcome.TargetNotMaterialized]
    ).toBe(1);
  });

  it("keeps holding on the delivery that OPENS the hold, however old the session", async () => {
    const { tx, retained } = unresolvableTx();

    const result = await persistMonitoredSessionActivity(
      tx as never,
      heldDelivery(PAST_CEILING, null)
    );

    expect(result.retryRequired).toBe(true);
    expect(
      result.outcomeCounts[MonitoredActivityOutcome.TargetHoldExpired]
    ).toBe(0);
    expect(retained()).toHaveLength(0);
  });

  it("keeps holding while the session itself is younger than the ceiling", async () => {
    const { tx, retained } = unresolvableTx();

    const result = await persistMonitoredSessionActivity(
      tx as never,
      heldDelivery(PAST_CEILING, new Date(PAST_CEILING.getTime() - 1000))
    );

    expect(result.retryRequired).toBe(true);
    expect(
      result.outcomeCounts[MonitoredActivityOutcome.TargetHoldExpired]
    ).toBe(0);
    expect(retained()).toHaveLength(0);
  });

  it("expires the session's whole hold once ANY candidate is past the ceiling", async () => {
    const { tx, retained } = unresolvableTx();
    const stale = pullRequestRef({
      ...EVENT,
      sourceEventId: "monitored_session_v1:stale",
    });
    const fresh = pullRequestRef({
      ...EVENT,
      sourceEventId: "monitored_session_v1:fresh",
      occurredAt: new Date(PAST_CEILING.getTime() - 60_000).toISOString(),
    });

    const result = await persistMonitoredSessionActivity(tx as never, {
      ...heldDelivery(PAST_CEILING),
      artifactRefs: [stale, fresh],
    });

    expect(result.retryRequired).toBe(false);
    expect(retained()).toHaveLength(2);
  });

  it("sweeps rather than settles a forward-skewed occurredAt once the hold has stood past the ceiling", () => {
    const skewed = candidate(
      new Date(PAST_CEILING.getTime() + 15 * 60_000).toISOString()
    );
    const longHold = collectExpiredMonitoredActivityHolds(
      [skewed],
      PAST_CEILING,
      LONG_STANDING_HOLD_START
    );
    const youngHold = collectExpiredMonitoredActivityHolds(
      [skewed],
      PAST_CEILING,
      new Date(PAST_CEILING.getTime() - 1000)
    );

    expect([...longHold.expired]).toEqual([
      monitoredActivityCandidateIdentity(skewed),
    ]);
    expect(longHold.ownAge.size).toBe(0);
    expect(youngHold.expired.size).toBe(0);
  });

  it("expires a forward-skewed event once the delivery clock overtakes it", () => {
    const skewed = new Date(PAST_CEILING.getTime() + 15 * 60_000);
    expect(
      collectExpiredMonitoredActivityHolds(
        [candidate(skewed.toISOString())],
        new Date(skewed.getTime() + MONITORED_ACTIVITY_HOLD_CEILING_MS + 1000),
        LONG_STANDING_HOLD_START
      ).expired.size
    ).toBe(1);
  });

  it("bounds a LONE forward-skewed held candidate by the hold ceiling, then holds it afresh", async () => {
    const skewed = new Date(PAST_CEILING.getTime() + 15 * 60_000);
    const lone = {
      ...heldDelivery(PAST_CEILING),
      artifactRefs: [
        pullRequestRef({ ...EVENT, occurredAt: skewed.toISOString() }),
      ],
    };
    const { tx } = unresolvableTx();

    const swept = await persistMonitoredSessionActivity(tx as never, lone);
    const next = await persistMonitoredSessionActivity(tx as never, {
      ...lone,
      receivedAt: new Date(PAST_CEILING.getTime() + 60_000),
      monitoredActivityHeldSince: null,
    });

    expect(swept.retryRequired).toBe(false);
    expect(
      swept.outcomeCounts[MonitoredActivityOutcome.TargetHoldExpired]
    ).toBe(1);
    expect(next.retryRequired).toBe(true);
  });

  it("measures an unparseable occurredAt from the hold's own start", () => {
    const malformed = candidate("not-a-date");
    const pastCeiling = collectExpiredMonitoredActivityHolds(
      [malformed],
      PAST_CEILING,
      LONG_STANDING_HOLD_START
    );
    const youngHold = collectExpiredMonitoredActivityHolds(
      [malformed],
      PAST_CEILING,
      new Date(PAST_CEILING.getTime() - 1000)
    );

    expect([...pastCeiling.ownAge]).toEqual([
      monitoredActivityCandidateIdentity(malformed),
    ]);
    expect(youngHold.expired.size).toBe(0);
  });

  it("still carries an unparseable occurredAt once a sibling trips it", () => {
    const malformed = candidate("not-a-date");
    const expired = collectExpiredMonitoredActivityHolds(
      [malformed, candidate(EVENT.occurredAt)],
      PAST_CEILING,
      LONG_STANDING_HOLD_START
    );

    expect(
      expired.expired.has(monitoredActivityCandidateIdentity(malformed))
    ).toBe(true);
  });

  it("does not let a RESOLVED stale ref expire a fresh held sibling", async () => {
    const { tx, retained } = persistenceTx();
    const stale = branchRef("feature/landed-hours-ago", {
      ...EVENT,
      sourceEventId: "monitored_session_v1:resolved-stale",
    });
    const fresh = pullRequestRef({
      ...EVENT,
      sourceEventId: "monitored_session_v1:fresh-held",
      occurredAt: new Date(PAST_CEILING.getTime() - 20_000).toISOString(),
    });

    const result = await persistMonitoredSessionActivity(tx as never, {
      ...heldDelivery(PAST_CEILING),
      artifactRefs: [stale, fresh],
    });

    expect(result.retryRequired).toBe(true);
    expect(
      result.outcomeCounts[MonitoredActivityOutcome.TargetHoldExpired]
    ).toBe(0);
    expect(retained()).toHaveLength(0);
  });

  it("reads the session's retained rows once when both the ceiling and the retraction need them", async () => {
    const { tx } = persistenceTx();
    const resolved = branchRef("feature/resolved", {
      ...EVENT,
      sourceEventId: "monitored_session_v1:resolved",
    });

    await persistMonitoredSessionActivity(tx as never, {
      ...heldDelivery(WITHIN_CEILING),
      artifactRefs: [resolved, pullRequestRef()],
    });

    const retainedReads = tx.$queryRaw.mock.calls.filter((call: unknown[]) =>
      isRetainedMonitoredActivityRowsQuery(call[0])
    );
    expect(retainedReads).toHaveLength(1);
  });

  it("asks the retained read for this delivery's targets only", async () => {
    const { tx } = persistenceTx();
    const resolved = branchRef("feature/resolved", {
      ...EVENT,
      sourceEventId: "monitored_session_v1:resolved",
    });

    await persistMonitoredSessionActivity(tx as never, {
      ...heldDelivery(WITHIN_CEILING),
      artifactRefs: [resolved, pullRequestRef()],
    });

    const [read] = tx.$queryRaw.mock.calls.filter((call: unknown[]) =>
      isRetainedMonitoredActivityRowsQuery(call[0])
    );
    expect(retainedRowsQueryTargets(read?.[0])).toEqual(
      expect.arrayContaining([
        {
          kind: resolved.kind,
          repositoryFullName: resolved.repositoryFullName,
          targetName: resolved.branchName,
        },
        {
          kind: pullRequestRef().kind,
          repositoryFullName: pullRequestRef().repositoryFullName,
          targetName: String(pullRequestRef().prNumber),
        },
      ])
    );
    expect(retainedRowsQueryTargets(read?.[0])).toHaveLength(2);
  });

  it("opens the hold on the delivery that first needs a retry", async () => {
    const { tx } = unresolvableTx();

    const result = await persistMonitoredSessionActivity(
      tx as never,
      heldDelivery(PAST_CEILING, null)
    );

    expect(result.holdRetained).toBe(true);
  });

  it("closes the hold on the delivery that resolves it", async () => {
    const { tx } = unresolvableTx();

    const result = await persistMonitoredSessionActivity(
      tx as never,
      heldDelivery(PAST_CEILING)
    );

    expect(result.holdRetained).toBe(false);
  });
});

describe("collectExpiredMonitoredActivityHolds (ISS-11427)", () => {
  it("names only the candidates past the ceiling", () => {
    const stale = candidate(EVENT.occurredAt);
    const fresh = candidate(new Date(PAST_CEILING).toISOString());

    const expired = collectExpiredMonitoredActivityHolds(
      [stale, fresh],
      PAST_CEILING,
      LONG_STANDING_HOLD_START
    );

    assert.deepEqual(
      [...expired.expired],
      [monitoredActivityCandidateIdentity(stale)]
    );
  });
});

describe("recordMonitoredActivityHoldStart (ISS-11427)", () => {
  function updateTx() {
    const update = vi.fn().mockResolvedValue({});
    return { update, tx: { sessionDetail: { update } } };
  }

  function record(
    tx: unknown,
    input: {
      storedHeldSince: Date | null;
      holdRetained: boolean;
      chunk?: { index: number; total: number } | null;
      storedPartRetained?: boolean | null;
    }
  ) {
    return recordMonitoredActivityHoldStart(tx as never, {
      sessionArtifactId: SESSION_ARTIFACT_ID,
      storedPartRetained: null,
      chunk: null,
      receivedAt: PAST_CEILING,
      ...input,
    });
  }

  it("stamps the delivery instant on the hold's FIRST delivery", async () => {
    const { tx, update } = updateTx();

    await record(tx, { storedHeldSince: null, holdRetained: true });

    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][0]).toMatchObject({
      where: { artifactId: SESSION_ARTIFACT_ID },
      data: { monitoredActivityHeldSince: PAST_CEILING },
    });
  });

  it("clears the start when an unsplit delivery releases the hold", async () => {
    const { tx, update } = updateTx();

    await record(tx, {
      storedHeldSince: LONG_STANDING_HOLD_START,
      holdRetained: false,
    });

    expect(update.mock.calls[0][0].data).toEqual({
      monitoredActivityHeldSince: null,
    });
  });

  it("writes nothing while a standing hold simply continues", async () => {
    const { tx, update } = updateTx();

    await record(tx, {
      storedHeldSince: LONG_STANDING_HOLD_START,
      holdRetained: true,
    });

    expect(update).not.toHaveBeenCalled();
  });

  it("writes nothing on an ordinary unheld sync", async () => {
    const { tx, update } = updateTx();

    await record(tx, { storedHeldSince: null, holdRetained: false });

    expect(update).not.toHaveBeenCalled();
  });
});

describe("recordMonitoredActivityHoldStart across a split (ISS-12031)", () => {
  async function deliverSplit(
    stored: { heldSince: Date | null; partRetained: boolean | null },
    partsRetained: readonly boolean[]
  ) {
    const row = { ...stored };
    const update = vi.fn(
      ({
        data,
      }: {
        data: {
          monitoredActivityHeldSince?: Date | null;
          monitoredActivityHoldPartRetained?: boolean;
        };
      }) => {
        if ("monitoredActivityHeldSince" in data) {
          row.heldSince = data.monitoredActivityHeldSince ?? null;
        }
        if (data.monitoredActivityHoldPartRetained !== undefined) {
          row.partRetained = data.monitoredActivityHoldPartRetained;
        }
        return Promise.resolve({});
      }
    );
    for (const [index, holdRetained] of partsRetained.entries()) {
      await recordMonitoredActivityHoldStart(
        { sessionDetail: { update } } as never,
        {
          sessionArtifactId: SESSION_ARTIFACT_ID,
          storedHeldSince: row.heldSince,
          storedPartRetained: row.partRetained,
          holdRetained,
          chunk: { index, total: partsRetained.length },
          receivedAt: PAST_CEILING,
        }
      );
    }
    return row;
  }

  it("keeps a standing start when an early part is clear and a later one holds", async () => {
    const row = await deliverSplit(
      { heldSince: LONG_STANDING_HOLD_START, partRetained: null },
      [false, true]
    );

    expect(row.heldSince).toBe(LONG_STANDING_HOLD_START);
  });

  it("keeps it when an early part holds and the last part is clear", async () => {
    const row = await deliverSplit(
      { heldSince: LONG_STANDING_HOLD_START, partRetained: null },
      [true, false, false]
    );

    expect(row.heldSince).toBe(LONG_STANDING_HOLD_START);
  });

  it("releases on the last part once no part of the split retained", async () => {
    const row = await deliverSplit(
      { heldSince: LONG_STANDING_HOLD_START, partRetained: true },
      [false, false]
    );

    expect(row.heldSince).toBeNull();
  });

  it("does not let a previous attempt's marker block this split's release", async () => {
    const first = await deliverSplit(
      { heldSince: LONG_STANDING_HOLD_START, partRetained: null },
      [false, true]
    );
    const retry = await deliverSplit(
      { heldSince: first.heldSince, partRetained: first.partRetained },
      [false, false]
    );

    expect(first.partRetained).toBe(true);
    expect(retry.heldSince).toBeNull();
  });

  it("opens the hold on the part that first retains", async () => {
    const row = await deliverSplit({ heldSince: null, partRetained: null }, [
      false,
      true,
    ]);

    expect(row.heldSince).toBe(PAST_CEILING);
  });
});

describe("reportAbandonedMonitoredActivityHolds (ISS-11427)", () => {
  const context = {
    computeTargetId: "019ff900-0000-7000-8000-00000000000c",
    organizationId: ORGANIZATION_ID,
  };

  beforeEach(() => {
    vi.restoreAllMocks();
    resetAbandonedMonitoredActivityHoldThrottle();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("warns once with the abandoned count", () => {
    const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);

    reportAbandonedMonitoredActivityHolds(context, 3);

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][1]).toMatchObject({
      computeTargetId: context.computeTargetId,
      organizationId: context.organizationId,
      holdExpiredCount: 3,
      holdCeilingMs: MONITORED_ACTIVITY_HOLD_CEILING_MS,
    });
  });

  it("stays silent when nothing was abandoned", () => {
    const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);

    reportAbandonedMonitoredActivityHolds(context, 0);

    expect(warn).not.toHaveBeenCalled();
  });

  it("spends a per-organization budget instead of one warn per batch", () => {
    const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);

    for (let index = 0; index < 25; index += 1) {
      reportAbandonedMonitoredActivityHolds(context, 1);
    }

    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("keeps a second organization's first warn out of the first one's budget", () => {
    const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);

    reportAbandonedMonitoredActivityHolds(context, 1);
    reportAbandonedMonitoredActivityHolds(
      { ...context, organizationId: "019ff900-0000-7000-8000-00000000000d" },
      1
    );

    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("flushes what the budget suppressed as an aggregated rollup", () => {
    const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-28T00:00:00.000Z"));
    reportAbandonedMonitoredActivityHolds(context, 1);
    reportAbandonedMonitoredActivityHolds(context, 1);
    reportAbandonedMonitoredActivityHolds(context, 1);
    vi.setSystemTime(new Date("2026-09-28T00:05:00.000Z"));

    reportAbandonedMonitoredActivityHolds(context, 1);

    expect(warn.mock.calls.map(([, fields]) => fields)).toContainEqual(
      expect.objectContaining({ occurrences: 2, aggregated: true })
    );
  });
});
