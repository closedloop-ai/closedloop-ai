import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { asUpsertTx } from "@/__tests__/support/agent-sessions/attribution/allocation-invalidation.test-helpers";

const recordSessionAllocationInvalidation = vi.hoisted(() => vi.fn());
vi.mock("./attribution/allocation-invalidation-sink", () => ({
  recordSessionAllocationInvalidation,
}));

const flag = vi.hoisted(() => ({ readOn: true }));
vi.mock("@/lib/attribution-evidence-policy-feature", () => ({
  isAttributionEvidenceReadOnForOrganization: () => flag.readOn,
}));

const { persistSessionActivitySegments } = await import(
  "./activity-segment-persistence"
);

const ORGANIZATION = "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa";
const SESSION = "cccccccc-cccc-7ccc-8ccc-cccccccccccc";

function replaceLaneTx() {
  return asUpsertTx({
    agentSessionActivitySegment: {
      findFirst: () => Promise.resolve(null),
      deleteMany: () => Promise.resolve({ count: 0 }),
      createMany: () => Promise.resolve({ count: 1 }),
    },
  });
}

function storedTilingTx(before: string, after: string) {
  return asUpsertTx({
    agentSessionActivitySegment: {
      findFirst: () => Promise.resolve({ classifierVersion: 3 }),
      deleteMany: () => Promise.resolve({ count: 1 }),
      createMany: () => Promise.resolve({ count: 1 }),
    },
    $queryRaw: vi
      .fn()
      .mockResolvedValueOnce([{ digest: before }])
      .mockResolvedValueOnce([{ digest: after }]),
  });
}

function appendLaneTx(count: number) {
  return asUpsertTx({
    agentSessionActivitySegment: {
      findFirst: () => Promise.resolve({ classifierVersion: 3 }),
      createMany: () => Promise.resolve({ count }),
    },
  });
}

function laterChunk(): SyncedAgentSession {
  return {
    activitySegmentRows: [segmentRow()],
    chunk: { index: 1, total: 2 },
  } as SyncedAgentSession;
}

function segmentRow(): NonNullable<
  SyncedAgentSession["activitySegmentRows"]
>[number] {
  return {
    phase: "implementation",
    startMs: 1,
    endMs: 2,
    confidence: 1,
    evidenceLayers: [],
    version: 3,
  };
}

beforeEach(() => {
  recordSessionAllocationInvalidation.mockClear();
  flag.readOn = true;
});

describe("persistSessionActivitySegments allocation invalidation", () => {
  it("names the session whose tiling it replaced", async () => {
    await persistSessionActivitySegments(
      replaceLaneTx(),
      SESSION,
      ORGANIZATION,
      { activitySegmentRows: [segmentRow()] } as SyncedAgentSession
    );

    expect(recordSessionAllocationInvalidation).toHaveBeenCalledWith({
      organizationId: ORGANIZATION,
      sessionIds: [SESSION],
    });
  });

  it("names the session whose stored tiling the replace changed", async () => {
    await persistSessionActivitySegments(
      storedTilingTx("before", "after"),
      SESSION,
      ORGANIZATION,
      { activitySegmentRows: [segmentRow()] } as SyncedAgentSession
    );

    expect(recordSessionAllocationInvalidation).toHaveBeenCalledWith({
      organizationId: ORGANIZATION,
      sessionIds: [SESSION],
    });
  });

  it("names nothing when the replace wrote back the tiling it deleted (ISS-13922)", async () => {
    await persistSessionActivitySegments(
      storedTilingTx("same", "same"),
      SESSION,
      ORGANIZATION,
      { activitySegmentRows: [segmentRow()] } as SyncedAgentSession
    );

    expect(recordSessionAllocationInvalidation).not.toHaveBeenCalled();
  });

  it("names the session without reading a digest where the sync read the flag off", async () => {
    flag.readOn = false;
    const tx = storedTilingTx("same", "same");

    await persistSessionActivitySegments(tx, SESSION, ORGANIZATION, {
      activitySegmentRows: [segmentRow()],
    } as SyncedAgentSession);

    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(recordSessionAllocationInvalidation).toHaveBeenCalledWith({
      organizationId: ORGANIZATION,
      sessionIds: [SESSION],
    });
  });

  it("names the session a later chunk appended rows to", async () => {
    await persistSessionActivitySegments(
      appendLaneTx(1),
      SESSION,
      ORGANIZATION,
      laterChunk(),
      false
    );

    expect(recordSessionAllocationInvalidation).toHaveBeenCalledWith({
      organizationId: ORGANIZATION,
      sessionIds: [SESSION],
    });
  });

  it("names nothing when every appended row was already stored (ISS-13922)", async () => {
    await persistSessionActivitySegments(
      appendLaneTx(0),
      SESSION,
      ORGANIZATION,
      laterChunk(),
      false
    );

    expect(recordSessionAllocationInvalidation).not.toHaveBeenCalled();
  });

  it("names nothing for a payload that carries no tiling stream", async () => {
    await persistSessionActivitySegments(
      asUpsertTx({}),
      SESSION,
      ORGANIZATION,
      {} as SyncedAgentSession
    );

    expect(recordSessionAllocationInvalidation).not.toHaveBeenCalled();
  });
});
