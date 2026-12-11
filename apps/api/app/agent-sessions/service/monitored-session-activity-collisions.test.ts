import {
  BranchActivityAtomVersion,
  BranchActivityAttributionKind,
  BranchActivityEvidenceCompleteness,
  BranchActivitySource,
} from "@repo/api/src/types/branch-activity";
import { MonitoredSessionActivityEventKind } from "@repo/api/src/types/branch-activity-kind";
import { describe, expect, it, vi } from "vitest";
import { BranchActivityPersistStatus } from "@/app/branches/branch-activity-evidence";
import { persistMonitoredEventIdCollisions } from "./monitored-session-activity-collisions";

const persistBatch = vi.hoisted(() => vi.fn());

vi.mock(
  "@/app/branches/branch-activity-evidence-batch",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/app/branches/branch-activity-evidence-batch")
    >()),
    persistBranchActivityAtomsInTransaction: persistBatch,
  })
);

const ORGANIZATION_ID = "019ff900-1462-7000-8000-000000000001";
const BRANCH_ID = "019ff900-1462-7000-8000-000000000002";
const STORED_AT = "2026-10-20T10:05:00.000Z";
const SHIFTED_AT = "2026-10-20T10:09:00.000Z";
const SHIFTED_AT_NO_MS = "2026-10-20T10:09:00Z";
const RECEIVED_AT = new Date("2026-11-25T16:00:00.000Z");
const COLLISION_ID_PATTERN = /^monitored_session_v2_collision:[0-9a-f]{64}$/;

describe("persistMonitoredEventIdCollisions (ISS-14462)", () => {
  it("stores a record whose stored event id holds another timestamp under its own id", async () => {
    persistBatch
      .mockResolvedValueOnce([{ status: BranchActivityPersistStatus.Inserted }])
      .mockResolvedValueOnce([
        { status: BranchActivityPersistStatus.Replayed },
      ]);
    const records = [
      record("v2:quiet", STORED_AT),
      record("v2:48", SHIFTED_AT),
    ];

    const settled = await persistMonitoredEventIdCollisions(
      txStoring([{ sourceEventId: "v2:48", occurredAt: STORED_AT }]),
      { organizationId: ORGANIZATION_ID, receivedAt: RECEIVED_AT },
      records,
      [
        { status: BranchActivityPersistStatus.Replayed },
        { status: BranchActivityPersistStatus.Conflict },
      ]
    );

    expect(settled).toEqual({
      results: [
        { status: BranchActivityPersistStatus.Replayed },
        { status: BranchActivityPersistStatus.Inserted },
      ],
      collided: [1],
    });
    const [, input] = persistBatch.mock.calls[0];
    expect(input.records).toHaveLength(1);
    expect(input.records[0].atom).toMatchObject({
      occurredAt: SHIFTED_AT,
      sourceEventId: expect.stringMatching(COLLISION_ID_PATTERN),
    });
    const retried = await persistMonitoredEventIdCollisions(
      txStoring([{ sourceEventId: "v2:48", occurredAt: STORED_AT }]),
      { organizationId: ORGANIZATION_ID, receivedAt: RECEIVED_AT },
      [record("v2:quiet", STORED_AT), record("v2:48", SHIFTED_AT_NO_MS)],
      [
        { status: BranchActivityPersistStatus.Replayed },
        { status: BranchActivityPersistStatus.Conflict },
      ]
    );
    expect(persistBatch.mock.calls[1][1].records[0].atom.sourceEventId).toBe(
      input.records[0].atom.sourceEventId
    );
    expect(retried.collided).toEqual([]);
  });

  it("keeps the conflict, without throwing, for an occurredAt that does not parse", async () => {
    const results = [{ status: BranchActivityPersistStatus.Conflict }];

    const settled = await persistMonitoredEventIdCollisions(
      txStoring([{ sourceEventId: "v2:48", occurredAt: STORED_AT }]),
      { organizationId: ORGANIZATION_ID, receivedAt: RECEIVED_AT },
      [record("v2:48", "not-a-date")],
      results
    );

    expect(settled).toEqual({ results, collided: [] });
    expect(persistBatch).not.toHaveBeenCalled();
  });

  it("stores a record whose stored event id holds another kind under its own id", async () => {
    persistBatch.mockResolvedValue([
      { status: BranchActivityPersistStatus.Inserted },
    ]);

    const settled = await persistMonitoredEventIdCollisions(
      txStoring([
        {
          sourceEventId: "v2:48",
          occurredAt: SHIFTED_AT,
          activityKind: MonitoredSessionActivityEventKind.AgentRead,
        },
      ]),
      { organizationId: ORGANIZATION_ID, receivedAt: RECEIVED_AT },
      [record("v2:quiet", STORED_AT), record("v2:48", SHIFTED_AT)],
      [
        { status: BranchActivityPersistStatus.Inserted },
        { status: BranchActivityPersistStatus.Conflict },
      ]
    );

    expect(settled.collided).toEqual([1]);
  });

  it("keeps the conflict when the stored atom differs only in attribution", async () => {
    const results = [
      { status: BranchActivityPersistStatus.Inserted },
      { status: BranchActivityPersistStatus.Conflict },
    ];

    const settled = await persistMonitoredEventIdCollisions(
      txStoring([{ sourceEventId: "v2:48", occurredAt: SHIFTED_AT }]),
      { organizationId: ORGANIZATION_ID, receivedAt: RECEIVED_AT },
      [record("v2:quiet", STORED_AT), record("v2:48", SHIFTED_AT)],
      results
    );

    expect(settled).toEqual({ results, collided: [] });
    expect(persistBatch).not.toHaveBeenCalled();
  });
});

function record(sourceEventId: string, occurredAt: string) {
  return {
    branchArtifactId: BRANCH_ID,
    atom: {
      version: BranchActivityAtomVersion.V1,
      source: BranchActivitySource.MonitoredSession,
      sourceEventId,
      occurredAt,
      kind: MonitoredSessionActivityEventKind.UserReference,
      attribution: { kind: BranchActivityAttributionKind.Branch },
      completeness: BranchActivityEvidenceCompleteness.Complete,
    },
  } as const;
}

function txStoring(
  rows: {
    sourceEventId: string;
    occurredAt: string;
    activityKind?: MonitoredSessionActivityEventKind;
  }[]
) {
  return {
    branchActivityAtom: {
      findMany: vi.fn(() =>
        rows.map((row) => ({
          branchArtifactId: BRANCH_ID,
          source: BranchActivitySource.MonitoredSession,
          sourceEventId: row.sourceEventId,
          occurredAt: new Date(row.occurredAt),
          activityKind:
            row.activityKind ?? MonitoredSessionActivityEventKind.UserReference,
        }))
      ),
    },
  } as never;
}
