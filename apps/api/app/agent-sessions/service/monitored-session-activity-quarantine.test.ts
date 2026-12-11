import { BranchActivityEvidenceCompleteness } from "@repo/api/src/types/branch-activity";
import {
  MonitoredSessionActivityEventKind,
  type SyncedMonitoredSessionActivityEvent,
} from "@repo/api/src/types/session-monitored-activity";
import { describe, expect, it } from "vitest";
import {
  EVENT,
  NO_PR_LANE_DEFERRALS,
  NO_REPOSITORY_AUTHORITY,
  ORGANIZATION_ID,
  persistenceTx,
  pullRequestRef,
  RESOLVED_PR_DETAILS,
} from "@/__tests__/support/agent-sessions/monitored-session-activity.test-fixtures";
import { MAX_TRUSTED_FUTURE_SKEW_MS } from "@/lib/trusted-timestamp";
import { persistMonitoredSessionActivity } from "./monitored-session-activity";
import { MonitoredActivityOutcome } from "./monitored-session-activity-persistence";
import type { MonitoredActivityQuarantineRow } from "./monitored-session-activity-quarantine";
import { bindParameterChunkSize } from "./write-chunking";

const SESSION_ARTIFACT_ID = "019ff900-0000-7000-8000-000000000004";
const QUARANTINE_CONFLICT_MESSAGE =
  "conflicting monitored activity quarantine identity";
const RETIRED_PER_SESSION_CAP = 100;
const QUARANTINE_READ_CHUNK = bindParameterChunkSize(1, 2);
const QUARANTINE_INSERT_CHUNK = bindParameterChunkSize(8, 0);
const CARRIER_CONFLICT_MESSAGE = "conflicting monitored activity carrier";

const RECEIVED_AT = new Date("2026-08-12T12:00:00.000Z");
const FUTURE_OCCURRED_AT = new Date(
  RECEIVED_AT.getTime() + 2 * MAX_TRUSTED_FUTURE_SKEW_MS
).toISOString();

const FUTURE_EVENT = {
  ...EVENT,
  occurredAt: FUTURE_OCCURRED_AT,
} satisfies SyncedMonitoredSessionActivityEvent;

function persistInput(event: SyncedMonitoredSessionActivityEvent) {
  return {
    organizationId: ORGANIZATION_ID,
    sessionArtifactId: SESSION_ARTIFACT_ID,
    artifactRefs: [pullRequestRef(event)],
    pullRequestLane: {
      details: RESOLVED_PR_DETAILS,
      deferrals: NO_PR_LANE_DEFERRALS,
    },
    repositoryIdentity: NO_REPOSITORY_AUTHORITY,
    receivedAt: RECEIVED_AT,
  };
}

function persistManyFutureInput(count: number) {
  const events = Array.from({ length: count }, (_, index) => ({
    ...FUTURE_EVENT,
    sourceEventId: `${FUTURE_EVENT.sourceEventId}-${index}`,
  }));
  return {
    ...persistInput(FUTURE_EVENT),
    artifactRefs: [
      {
        ...pullRequestRef(FUTURE_EVENT),
        monitoredSessionActivity: {
          completeness: BranchActivityEvidenceCompleteness.Complete,
          events,
        },
      },
    ],
  };
}

async function captureWrittenAnchor(
  event: SyncedMonitoredSessionActivityEvent
): Promise<MonitoredActivityQuarantineRow> {
  const { tx } = persistenceTx();
  await persistMonitoredSessionActivity(tx as never, persistInput(event));
  const written = tx.monitoredSessionActivityQuarantine.createMany.mock
    .calls[0][0].data[0] as MonitoredActivityQuarantineRow;
  return written;
}

function txReturningQuarantineRow(row: MonitoredActivityQuarantineRow) {
  const harness = persistenceTx();
  harness.tx.monitoredSessionActivityQuarantine.findMany.mockImplementation(
    () => [row]
  );
  return harness;
}

describe("monitored activity quarantine — no identity cap, chunked statements (ISS-9860)", () => {
  it("anchors every new future identity past the retired per-session cap without a throw", async () => {
    const { tx } = persistenceTx();
    const count = RETIRED_PER_SESSION_CAP + 1;

    const result = await persistMonitoredSessionActivity(
      tx as never,
      persistManyFutureInput(count)
    );

    expect(result.retryRequired).toBe(true);
    expect(result.persistedCount).toBe(0);
    expect(
      result.outcomeCounts[MonitoredActivityOutcome.FutureRetryRequired]
    ).toBe(count);
    expect(writtenQuarantineRows(tx)).toBe(count);
    expect(tx.branchActivityAtom.createMany).not.toHaveBeenCalled();
    expect(tx.branchActivityAtom.createManyAndReturn).not.toHaveBeenCalled();
  });

  it("splits the identity read and the anchor insert at the bind budget for a page wider than one chunk", async () => {
    const { tx } = persistenceTx();
    const count = QUARANTINE_READ_CHUNK + 1;

    const result = await persistMonitoredSessionActivity(
      tx as never,
      persistManyFutureInput(count)
    );

    expect(
      result.outcomeCounts[MonitoredActivityOutcome.FutureRetryRequired]
    ).toBe(count);
    const readChunks = Math.ceil(count / QUARANTINE_READ_CHUNK);
    expect(readChunks).toBe(2);
    expect(
      tx.monitoredSessionActivityQuarantine.findMany
    ).toHaveBeenCalledTimes(2 * readChunks);
    for (const [args] of tx.monitoredSessionActivityQuarantine.findMany.mock
      .calls) {
      expect(args.where.eventIdentityHash.in.length).toBeLessThanOrEqual(
        QUARANTINE_READ_CHUNK
      );
    }
    const insertChunks = Math.ceil(count / QUARANTINE_INSERT_CHUNK);
    expect(insertChunks).toBeGreaterThan(1);
    expect(
      tx.monitoredSessionActivityQuarantine.createMany
    ).toHaveBeenCalledTimes(insertChunks);
    for (const [args] of tx.monitoredSessionActivityQuarantine.createMany.mock
      .calls) {
      expect(args.data.length).toBeLessThanOrEqual(QUARANTINE_INSERT_CHUNK);
    }
    expect(writtenQuarantineRows(tx)).toBe(count);
  });
});

describe("monitored activity quarantine — conflicting anchor (ISS-8131 items 4-5)", () => {
  it("rejects on the FINGERPRINT arm alone when only the event kind changed", async () => {
    const stored = await captureWrittenAnchor(FUTURE_EVENT);
    const { tx } = txReturningQuarantineRow(stored);
    const reKinded = {
      ...FUTURE_EVENT,
      kind: MonitoredSessionActivityEventKind.AgentAction,
    } satisfies SyncedMonitoredSessionActivityEvent;

    await expect(
      persistMonitoredSessionActivity(tx as never, persistInput(reKinded))
    ).rejects.toThrow(QUARANTINE_CONFLICT_MESSAGE);
    expect(tx.branchActivityAtom.createMany).not.toHaveBeenCalled();
  });

  it("rejects on the OCCURRED-AT arm alone when a corrupt row's column disagrees with its own fingerprint", async () => {
    const stored = await captureWrittenAnchor(FUTURE_EVENT);
    const { tx } = txReturningQuarantineRow({
      ...stored,
      occurredAt: new Date(Date.parse(FUTURE_OCCURRED_AT) + 60_000),
    });

    await expect(
      persistMonitoredSessionActivity(tx as never, persistInput(FUTURE_EVENT))
    ).rejects.toThrow(QUARANTINE_CONFLICT_MESSAGE);
    expect(tx.branchActivityAtom.createMany).not.toHaveBeenCalled();
  });

  it("rejects on the TRUSTED-BOUNDARY arm alone when a stored anchor was never future-dated", async () => {
    const stored = await captureWrittenAnchor(FUTURE_EVENT);
    const { tx } = txReturningQuarantineRow({
      ...stored,
      receivedAt: stored.occurredAt,
    });

    await expect(
      persistMonitoredSessionActivity(tx as never, persistInput(FUTURE_EVENT))
    ).rejects.toThrow(QUARANTINE_CONFLICT_MESSAGE);
    expect(tx.branchActivityAtom.createMany).not.toHaveBeenCalled();
  });

  it("throws NOTHING and re-reports the future candidate on an identical re-send", async () => {
    const stored = await captureWrittenAnchor(FUTURE_EVENT);
    const { tx } = txReturningQuarantineRow(stored);

    const result = await persistMonitoredSessionActivity(
      tx as never,
      persistInput(FUTURE_EVENT)
    );

    expect(result.retryRequired).toBe(true);
    expect(result.persistedCount).toBe(0);
    expect(
      result.outcomeCounts[MonitoredActivityOutcome.FutureRetryRequired]
    ).toBe(1);
    expect(tx.branchActivityAtom.createMany).not.toHaveBeenCalled();
  });

  it("is a DIFFERENT throw from the carrier-identity conflict", async () => {
    const stored = await captureWrittenAnchor(FUTURE_EVENT);
    const { tx } = txReturningQuarantineRow(stored);
    const reKinded = {
      ...FUTURE_EVENT,
      kind: MonitoredSessionActivityEventKind.AgentAction,
    } satisfies SyncedMonitoredSessionActivityEvent;

    await expect(
      persistMonitoredSessionActivity(tx as never, persistInput(reKinded))
    ).rejects.toThrow(
      expect.objectContaining({
        message: expect.not.stringContaining(CARRIER_CONFLICT_MESSAGE),
      })
    );
  });
});

function writtenQuarantineRows(
  tx: ReturnType<typeof persistenceTx>["tx"]
): number {
  return tx.monitoredSessionActivityQuarantine.createMany.mock.calls.reduce(
    (total, [args]) => total + args.data.length,
    0
  );
}
