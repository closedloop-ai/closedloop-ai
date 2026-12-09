import {
  MAX_SYNCED_ACTIVITY_SEGMENTS,
  type SyncedActivitySegmentRow,
  type SyncedAgentSession,
} from "@repo/api/src/types/agent-session";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POSTGRES_MAX_BIND_PARAMETERS } from "@/lib/postgres-bind-parameters";
import {
  ACTIVITY_SEGMENT_BIND_PARAMETERS_PER_ROW,
  ActivityTilingSkipReason,
  type ActivityTilingSkipReport,
  persistSessionActivitySegments,
} from "./activity-segment-persistence";
import type { AgentSessionUpsertTx } from "./records";

const { mockLog } = vi.hoisted(() => ({
  mockLog: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));
vi.mock("./attribution/allocation-invalidation-sink", () => ({
  recordSessionAllocationInvalidation: vi.fn(),
}));

vi.mock("@repo/observability/log", () => ({ log: mockLog }));

const ARTIFACT_ID = "session-artifact-1";
const ORGANIZATION_ID = "org-1";

function makeTx(storedVersion: number | null = null) {
  const findFirst = vi
    .fn()
    .mockResolvedValue(
      storedVersion === null ? null : { classifierVersion: storedVersion }
    );
  const deleteMany = vi.fn().mockResolvedValue({ count: 0 });
  const createMany = vi.fn().mockResolvedValue({ count: 0 });
  const tx = {
    agentSessionActivitySegment: { findFirst, deleteMany, createMany },
    $queryRaw: vi.fn().mockResolvedValue([]),
  } as unknown as AgentSessionUpsertTx;
  return { tx, findFirst, deleteMany, createMany };
}

function row(
  overrides: Partial<SyncedActivitySegmentRow> = {}
): SyncedActivitySegmentRow {
  return {
    phase: "implement",
    startMs: 0,
    endMs: 1000,
    confidence: 0.8,
    evidenceLayers: ["structural"],
    version: 4,
    workItemRef: null,
    subagentId: null,
    ...overrides,
  };
}

function sessionWith(
  rows: SyncedActivitySegmentRow[] | null | undefined
): SyncedAgentSession {
  return { activitySegmentRows: rows } as unknown as SyncedAgentSession;
}

function chunkedSessionWith(
  rows: SyncedActivitySegmentRow[] | null | undefined,
  chunk: { index: number; total: number }
): SyncedAgentSession {
  return { activitySegmentRows: rows, chunk } as unknown as SyncedAgentSession;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("persistSessionActivitySegments (FEA-3568 T3)", () => {
  it("no-ops when the field is absent (older desktop build)", async () => {
    const { tx, findFirst, deleteMany, createMany } = makeTx();
    await persistSessionActivitySegments(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      sessionWith(undefined)
    );
    expect(findFirst).not.toHaveBeenCalled();
    expect(deleteMany).not.toHaveBeenCalled();
    expect(createMany).not.toHaveBeenCalled();
  });

  it("no-ops when the field is null", async () => {
    const { tx, deleteMany, createMany } = makeTx();
    await persistSessionActivitySegments(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      sessionWith(null)
    );
    expect(deleteMany).not.toHaveBeenCalled();
    expect(createMany).not.toHaveBeenCalled();
  });

  it("replace-alls the tiling on first sync (no stored version), mapping fields incl. BigInt bounds", async () => {
    const { tx, deleteMany, createMany } = makeTx(null);
    await persistSessionActivitySegments(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      sessionWith([
        row({ phase: "plan", startMs: 0, endMs: 500, version: 4 }),
        row({
          phase: "implement",
          startMs: 500,
          endMs: 1500,
          version: 4,
          workItemRef: "FEA-3568",
          evidenceLayers: ["declared", "structural"],
        }),
      ])
    );
    expect(deleteMany).toHaveBeenCalledWith({
      where: {
        agentSessionId: ARTIFACT_ID,
        session: { artifact: { organizationId: ORGANIZATION_ID } },
      },
    });
    expect(createMany).toHaveBeenCalledTimes(1);
    expect(createMany).toHaveBeenCalledWith({
      data: [
        {
          agentSessionId: ARTIFACT_ID,
          phase: "plan",
          startMs: 0n,
          endMs: 500n,
          confidence: 0.8,
          evidenceLayers: ["structural"],
          classifierVersion: 4,
          workItemRef: null,
          subagentId: null,
        },
        {
          agentSessionId: ARTIFACT_ID,
          phase: "implement",
          startMs: 500n,
          endMs: 1500n,
          confidence: 0.8,
          evidenceLayers: ["declared", "structural"],
          classifierVersion: 4,
          workItemRef: "FEA-3568",
          subagentId: null,
        },
      ],
    });
  });

  it("replaces when the incoming classifier version is newer than stored", async () => {
    const { tx, deleteMany, createMany } = makeTx(3);
    await persistSessionActivitySegments(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      sessionWith([row({ version: 4 })])
    );
    expect(deleteMany).toHaveBeenCalledTimes(1);
    expect(createMany).toHaveBeenCalledTimes(1);
  });

  it("skips a stale replace when the incoming version is older than stored (no delete/create)", async () => {
    const { tx, deleteMany, createMany } = makeTx(5);
    await persistSessionActivitySegments(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      sessionWith([row({ version: 4 })])
    );
    expect(deleteMany).not.toHaveBeenCalled();
    expect(createMany).not.toHaveBeenCalled();
    expect(mockLog.warn).toHaveBeenCalledTimes(1);
  });

  it("rejects (logs + skips) an overlapping tiling without touching the DB", async () => {
    const { tx, findFirst, deleteMany, createMany } = makeTx();
    await persistSessionActivitySegments(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      sessionWith([
        row({ startMs: 0, endMs: 1000 }),
        row({ startMs: 500, endMs: 1500 }),
      ])
    );
    expect(findFirst).not.toHaveBeenCalled();
    expect(deleteMany).not.toHaveBeenCalled();
    expect(createMany).not.toHaveBeenCalled();
    expect(mockLog.warn).toHaveBeenCalledTimes(1);
  });

  it("no-ops on an explicit empty array (never wipes the stored tiling)", async () => {
    const { tx, findFirst, deleteMany, createMany } = makeTx(5);
    await persistSessionActivitySegments(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      sessionWith([])
    );
    expect(findFirst).not.toHaveBeenCalled();
    expect(deleteMany).not.toHaveBeenCalled();
    expect(createMany).not.toHaveBeenCalled();
  });
});

describe("persistSessionActivitySegments — ISS-4541 multi-part tiling", () => {
  it("opening chunk (shouldReplace) replace-alls, appending later chunks merges idempotently", async () => {
    const { tx, deleteMany, createMany } = makeTx(4);
    const sliceA = [
      row({ startMs: 0, endMs: 1000 }),
      row({ startMs: 1000, endMs: 2000 }),
    ];
    const sliceB = [
      row({ startMs: 2000, endMs: 3000 }),
      row({ startMs: 3000, endMs: 4000 }),
    ];

    await persistSessionActivitySegments(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      chunkedSessionWith(sliceA, { index: 0, total: 2 }),
      true
    );
    await persistSessionActivitySegments(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      chunkedSessionWith(sliceB, { index: 1, total: 2 }),
      false
    );

    expect(deleteMany).toHaveBeenCalledTimes(1);
    expect(createMany).toHaveBeenCalledTimes(2);
    const appendCall = createMany.mock.calls[1]?.[0];
    expect(appendCall.skipDuplicates).toBe(true);
    const insertedStarts = createMany.mock.calls
      .flatMap((call) => call[0].data as Array<{ startMs: bigint }>)
      .map((r) => Number(r.startMs))
      .sort((a, b) => a - b);
    expect(insertedStarts).toEqual([0, 1000, 2000, 3000]);
  });

  it("re-sending an append chunk stays idempotent (skipDuplicates, no delete)", async () => {
    const { tx, deleteMany, createMany } = makeTx(4);
    const sliceB = [row({ startMs: 2000, endMs: 3000 })];
    await persistSessionActivitySegments(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      chunkedSessionWith(sliceB, { index: 1, total: 2 }),
      false
    );
    await persistSessionActivitySegments(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      chunkedSessionWith(sliceB, { index: 1, total: 2 }),
      false
    );
    expect(deleteMany).not.toHaveBeenCalled();
    expect(createMany).toHaveBeenCalledTimes(2);
    for (const call of createMany.mock.calls) {
      expect(call[0].skipDuplicates).toBe(true);
    }
  });

  it("an append slice whose classifier version does NOT match the stored tiling is skipped (codex P1: no mixed-version tiling)", async () => {
    const { tx, deleteMany, createMany } = makeTx(5);
    const skips: ActivityTilingSkipReport = { refusalReason: null };
    await persistSessionActivitySegments(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      chunkedSessionWith([row({ startMs: 2000, endMs: 3000, version: 4 })], {
        index: 1,
        total: 2,
      }),
      false,
      skips
    );
    expect(deleteMany).not.toHaveBeenCalled();
    expect(createMany).not.toHaveBeenCalled();
    expect(mockLog.warn).toHaveBeenCalledTimes(1);
    expect(skips.refusalReason).toBe(ActivityTilingSkipReason.VersionMismatch);
  });

  it("appends a slice that opened on an empty stored tiling (ISS-10259)", async () => {
    const { tx, createMany } = makeTx(null);
    const skips: ActivityTilingSkipReport = { refusalReason: null };
    await persistSessionActivitySegments(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      chunkedSessionWith([row({ startMs: 2000, endMs: 3000, version: 4 })], {
        index: 1,
        total: 2,
      }),
      false,
      skips
    );
    expect(createMany).toHaveBeenCalledTimes(1);
    expect(createMany).toHaveBeenCalledWith(
      expect.objectContaining({ skipDuplicates: true })
    );
    expect(skips.refusalReason).toBeNull();
    expect(mockLog.warn).not.toHaveBeenCalled();
  });

  it("an opening chunk with an EMPTY slice still clears the prior revision's tiling (multi-part)", async () => {
    const { tx, deleteMany, createMany } = makeTx(5);
    await persistSessionActivitySegments(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      chunkedSessionWith([], { index: 0, total: 3 }),
      true
    );
    expect(deleteMany).toHaveBeenCalledTimes(1);
    expect(createMany).not.toHaveBeenCalled();
  });

  it("a multi-part opening chunk that OMITS the tiling field never wipes the stored tiling (codex P1)", async () => {
    const { tx, findFirst, deleteMany, createMany } = makeTx(5);
    await persistSessionActivitySegments(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      chunkedSessionWith(undefined, { index: 0, total: 3 }),
      true
    );
    expect(findFirst).not.toHaveBeenCalled();
    expect(deleteMany).not.toHaveBeenCalled();
    expect(createMany).not.toHaveBeenCalled();
  });

  it("a multi-part opening chunk with an EXPLICIT empty slice still clears (tiling rides its own chunks)", async () => {
    const { tx, deleteMany, createMany } = makeTx(5);
    await persistSessionActivitySegments(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      chunkedSessionWith([], { index: 0, total: 3 }),
      true
    );
    expect(deleteMany).toHaveBeenCalledTimes(1);
    expect(createMany).not.toHaveBeenCalled();
  });

  it("an UNCHUNKED empty tiling still no-ops even with shouldReplace (never wipes)", async () => {
    const { tx, deleteMany, createMany } = makeTx(5);
    await persistSessionActivitySegments(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      sessionWith([]),
      true
    );
    expect(deleteMany).not.toHaveBeenCalled();
    expect(createMany).not.toHaveBeenCalled();
  });

  it("an UNCHUNKED session with shouldReplace=false still REPLACE-alls (never drops the tiling into the append lane)", async () => {
    const { tx, deleteMany, createMany } = makeTx(null);
    await persistSessionActivitySegments(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      sessionWith([row({ startMs: 0, endMs: 1000, version: 1 })]),
      false
    );
    expect(deleteMany).toHaveBeenCalledTimes(1);
    expect(createMany).toHaveBeenCalledTimes(1);
    expect(mockLog.warn).not.toHaveBeenCalled();
  });

  it("backward compat: an OLD desktop replicating the full tiling in every chunk stays correct", async () => {
    const { tx, deleteMany, createMany } = makeTx(4);
    const fullTiling = [
      row({ startMs: 0, endMs: 1000 }),
      row({ startMs: 1000, endMs: 2000 }),
    ];
    await persistSessionActivitySegments(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      chunkedSessionWith(fullTiling, { index: 0, total: 2 }),
      true
    );
    await persistSessionActivitySegments(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      chunkedSessionWith(fullTiling, { index: 1, total: 2 }),
      false
    );
    expect(deleteMany).toHaveBeenCalledTimes(1);
    expect(createMany.mock.calls[1]?.[0].skipDuplicates).toBe(true);
  });
});

describe("activity-segment write chunking (ISS-8185)", () => {
  const OVER_LIMIT_ROW_COUNT = MAX_SYNCED_ACTIVITY_SEGMENTS;

  it("replace lane keeps every statement under the bind-parameter limit without dropping a span", async () => {
    const { tx, createMany } = makeTx(null);
    const tiling = longTiling(OVER_LIMIT_ROW_COUNT);

    await persistSessionActivitySegments(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      sessionWith(tiling),
      true
    );

    const emitted = emittedSegmentStatements(createMany);
    expect(emitted.length).toBeGreaterThan(0);
    for (const statement of emitted) {
      expect(statement.bindParameters).toBeLessThanOrEqual(
        POSTGRES_MAX_BIND_PARAMETERS
      );
    }
    expect(emitted.flatMap((statement) => statement.startsMs)).toEqual(
      tiling.map((segment) => segment.startMs)
    );
  });

  it("append lane keeps every statement under the bind-parameter limit and stays skipDuplicates", async () => {
    const { tx, createMany } = makeTx(4);
    const tiling = longTiling(OVER_LIMIT_ROW_COUNT);

    await persistSessionActivitySegments(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      chunkedSessionWith(tiling, { index: 1, total: 2 }),
      false
    );

    const emitted = emittedSegmentStatements(createMany);
    expect(emitted.length).toBeGreaterThan(0);
    for (const statement of emitted) {
      expect(statement.bindParameters).toBeLessThanOrEqual(
        POSTGRES_MAX_BIND_PARAMETERS
      );
    }
    expect(emitted.flatMap((statement) => statement.startsMs)).toEqual(
      tiling.map((segment) => segment.startMs)
    );
    for (const call of createMany.mock.calls) {
      expect(call[0].skipDuplicates).toBe(true);
    }
  });
});

function longTiling(count: number): SyncedActivitySegmentRow[] {
  return Array.from({ length: count }, (_, index) =>
    row({ startMs: index * 1000, endMs: index * 1000 + 500 })
  );
}

function emittedSegmentStatements(
  createMany: ReturnType<typeof vi.fn>
): Array<{ bindParameters: number; startsMs: number[] }> {
  const calls = createMany.mock.calls as [{ data: { startMs: bigint }[] }][];
  return calls.map(([args]) => ({
    bindParameters: args.data.length * ACTIVITY_SEGMENT_BIND_PARAMETERS_PER_ROW,
    startsMs: args.data.map((segment) => Number(segment.startMs)),
  }));
}

describe("persistSessionActivitySegments — the desktop's paginated chunk order (ISS-10259)", () => {
  const CLASSIFIER_VERSION = 16;
  const SLICES = [
    { index: 1, startMs: 2000 },
    { index: 2, startMs: 4000 },
  ] as const;

  function applyOpeningChunk(
    tx: AgentSessionUpsertTx,
    skips: ActivityTilingSkipReport,
    shouldReplace: boolean
  ): Promise<boolean> {
    return persistSessionActivitySegments(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      chunkedSessionWith([], { index: 0, total: 3 }),
      shouldReplace,
      skips
    );
  }

  async function applyTilingSlices(
    tx: AgentSessionUpsertTx,
    skips: ActivityTilingSkipReport
  ): Promise<void> {
    for (const slice of SLICES) {
      await persistSessionActivitySegments(
        tx,
        ARTIFACT_ID,
        ORGANIZATION_ID,
        chunkedSessionWith(
          [
            row({
              startMs: slice.startMs,
              endMs: slice.startMs + 1000,
              version: CLASSIFIER_VERSION,
            }),
          ],
          { index: slice.index, total: 3 }
        ),
        false,
        skips
      );
    }
  }

  it("stores every slice of the tiling, over the prior revision's", async () => {
    const { tx, storedStartsMs } = makeSequenceTx([
      { startMs: 0, classifierVersion: 15 },
    ]);
    const skips: ActivityTilingSkipReport = { refusalReason: null };

    await applyOpeningChunk(tx, skips, true);
    expect(storedStartsMs()).toEqual([]);

    await applyTilingSlices(tx, skips);

    expect(storedStartsMs()).toEqual([2000, 4000]);
    expect(skips.refusalReason).toBeNull();
  });

  it("re-prepared at an ADVANCING revision: chunk 0 clears, the slices restore the same tiling", async () => {
    const { tx, storedStartsMs } = makeSequenceTx();
    const skips: ActivityTilingSkipReport = { refusalReason: null };

    await applyOpeningChunk(tx, skips, true);
    await applyTilingSlices(tx, skips);
    await applyOpeningChunk(tx, skips, true);
    expect(storedStartsMs()).toEqual([]);
    await applyTilingSlices(tx, skips);

    expect(storedStartsMs()).toEqual([2000, 4000]);
    expect(skips.refusalReason).toBeNull();
  });

  it("redelivered at the COMMITTED revision: chunk 0 does NOT clear, and the re-sent slices are idempotent", async () => {
    const { tx, storedStartsMs } = makeSequenceTx();
    const skips: ActivityTilingSkipReport = { refusalReason: null };

    await applyOpeningChunk(tx, skips, true);
    await applyTilingSlices(tx, skips);
    expect(storedStartsMs()).toEqual([2000, 4000]);

    await applyOpeningChunk(tx, skips, false);
    expect(storedStartsMs()).toEqual([2000, 4000]);
    await applyTilingSlices(tx, skips);

    expect(storedStartsMs()).toEqual([2000, 4000]);
    expect(skips.refusalReason).toBeNull();
  });
});

function makeSequenceTx(
  seed: readonly { startMs: number; classifierVersion: number }[] = []
) {
  const stored = [...seed];
  const findFirst = vi.fn(() =>
    Promise.resolve(
      stored.length === 0
        ? null
        : {
            classifierVersion: stored.reduce(
              (max, segment) => Math.max(max, segment.classifierVersion),
              Number.NEGATIVE_INFINITY
            ),
          }
    )
  );
  const deleteMany = vi.fn(() => {
    const count = stored.length;
    stored.length = 0;
    return Promise.resolve({ count });
  });
  const createMany = vi.fn(
    (args: {
      data: { startMs: bigint; classifierVersion: number }[];
      skipDuplicates?: true;
    }) => {
      let count = 0;
      for (const segment of args.data) {
        const startMs = Number(segment.startMs);
        const collides = stored.some((held) => held.startMs === startMs);
        if (args.skipDuplicates && collides) {
          continue;
        }
        stored.push({ startMs, classifierVersion: segment.classifierVersion });
        count += 1;
      }
      return Promise.resolve({ count });
    }
  );
  const tx = {
    agentSessionActivitySegment: { findFirst, deleteMany, createMany },
  } as unknown as AgentSessionUpsertTx;
  return {
    tx,
    storedStartsMs: (): number[] =>
      stored
        .map((segment) => segment.startMs)
        .sort((left, right) => left - right),
  };
}
