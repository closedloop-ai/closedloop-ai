import type {
  SyncedActivitySegmentRow,
  SyncedAgentSession,
} from "@repo/api/src/types/agent-session";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { persistSessionActivitySegments } from "./activity-segment-persistence";
import type { AgentSessionUpsertTx } from "./records";

const { mockLog } = vi.hoisted(() => ({
  mockLog: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));
vi.mock("@repo/observability/log", () => ({ log: mockLog }));

const ARTIFACT_ID = "session-artifact-1";
const ORGANIZATION_ID = "org-1";

const SPREAD_BREAKING_ROW_COUNT = 500_000;

function makeTx(storedVersion: number | null = null) {
  const findFirst = vi
    .fn()
    .mockResolvedValue(
      storedVersion === null ? null : { classifierVersion: storedVersion }
    );
  const deleteMany = vi.fn().mockResolvedValue({ count: 0 });
  let createManyCalls = 0;
  const createMany = () => {
    createManyCalls += 1;
    return Promise.resolve({ count: 0 });
  };
  const tx = {
    agentSessionActivitySegment: { findFirst, deleteMany, createMany },
    $queryRaw: vi.fn().mockResolvedValue([]),
  } as unknown as AgentSessionUpsertTx;
  return {
    tx,
    findFirst,
    deleteMany,
    createManyCallCount: () => createManyCalls,
  };
}

function rowAt(index: number, version: number): SyncedActivitySegmentRow {
  return {
    phase: "implement",
    startMs: index * 10,
    endMs: index * 10 + 5,
    confidence: 0.8,
    evidenceLayers: ["structural"],
    version,
    workItemRef: null,
    subagentId: null,
  };
}

function sessionWith(rows: SyncedActivitySegmentRow[]): SyncedAgentSession {
  return { activitySegmentRows: rows } as unknown as SyncedAgentSession;
}

const UNSORTED_VERSIONS = [3, 7, 5];
const EXPECTED_MAX_VERSION = 7;

describe("activity-segment incoming version is folded, not spread (ISS-8330)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("resolves the maximum version across the slice, not the first or last row", async () => {
    const { tx, createManyCallCount } = makeTx(EXPECTED_MAX_VERSION);

    await persistSessionActivitySegments(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      sessionWith(UNSORTED_VERSIONS.map((v, i) => rowAt(i, v)))
    );

    expect(createManyCallCount()).toBeGreaterThan(0);
  });

  it("skips the replace when the folded maximum is below the stored version", async () => {
    const { tx, deleteMany, createManyCallCount } = makeTx(
      EXPECTED_MAX_VERSION + 1
    );

    await persistSessionActivitySegments(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      sessionWith(UNSORTED_VERSIONS.map((v, i) => rowAt(i, v)))
    );

    expect(deleteMany).not.toHaveBeenCalled();
    expect(createManyCallCount()).toBe(0);
    expect(mockLog.warn).toHaveBeenCalledWith(
      "activity-segment tiling is older than the stored tiling; skipping stale replace",
      expect.objectContaining({ incomingVersion: EXPECTED_MAX_VERSION })
    );
  });

  it("persists a slice far wider than the argument limit instead of throwing", async () => {
    const { tx, createManyCallCount } = makeTx(1);
    const rows = Array.from({ length: SPREAD_BREAKING_ROW_COUNT }, (_, index) =>
      rowAt(index, 1)
    );

    await expect(
      persistSessionActivitySegments(
        tx,
        ARTIFACT_ID,
        ORGANIZATION_ID,
        sessionWith(rows)
      )
    ).resolves.toBe(true);

    expect(createManyCallCount()).toBeGreaterThan(0);
  });
});
