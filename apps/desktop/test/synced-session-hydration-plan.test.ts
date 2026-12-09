import assert from "node:assert/strict";
import { test } from "vitest";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import {
  ACTIVITY_SEGMENT_ROW_HEAP_BYTES,
  EVENT_DATA_HEAP_BYTES_PER_SOURCE_BYTE,
  EVENT_ROW_HEAP_BYTES,
  estimateSessionHydrationHeapBytes,
  HYDRATION_ASSEMBLY_HEAP_MULTIPLIER,
  loadSyncedSessionHydrationCosts,
  METADATA_HEAP_BYTES_PER_SOURCE_BYTE,
  planSyncedSessionHydration,
  planSyncedSessionHydrationChunks,
  SYNCED_SESSION_HYDRATE_CHUNK_SIZE,
  SYNCED_SESSION_HYDRATE_MAX_CHUNK_IDS,
  SYNCED_SESSION_HYDRATION_HEAP_BUDGET_BYTES,
  type SyncedSessionHydrationCost,
  type SyncedSessionHydrationShape,
  sizingDegradeMessage,
  TOKEN_EVENT_COST_SUMMARY_HEAP_BYTES_PER_ROW,
  TOKEN_EVENT_ROW_HEAP_BYTES,
  UNKNOWN_SESSION_HYDRATION_HEAP_BYTES,
} from "../src/main/database/synced-session-hydration-plan.js";

const LIST_SHAPE: SyncedSessionHydrationShape = {
  omitEventData: true,
  omitTokenEventCostColumns: true,
};
const SYNC_SHAPE: SyncedSessionHydrationShape = {
  omitEventData: true,
  omitTokenEventCostColumns: false,
};
const FULL_SHAPE: SyncedSessionHydrationShape = {
  omitEventData: false,
  omitTokenEventCostColumns: false,
};

function cost(
  sessionId: string,
  overrides: Partial<Omit<SyncedSessionHydrationCost, "sessionId">> = {}
): SyncedSessionHydrationCost {
  return {
    sessionId,
    metadataBytes: 0,
    eventRowCount: 0,
    eventDataBytes: 0,
    tokenEventRowCount: 0,
    activitySegmentRowCount: 0,
    ...overrides,
  };
}

function costMap(
  entries: SyncedSessionHydrationCost[]
): Map<string, SyncedSessionHydrationCost> {
  return new Map(entries.map((entry) => [entry.sessionId, entry]));
}

const INVALID_SIZING_COUNTS: readonly (number | null)[] = [
  -1000,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  null,
];

const EVENT_DATA_SUM_SQL = /SUM\(LENGTH\(CAST\(e2\.data AS BLOB\)\)\)/;
const METADATA_BYTES_SQL = /LENGTH\(CAST\(s\.metadata AS BLOB\)\)/;
const ACTIVITY_SEGMENT_COUNT_SQL =
  /COUNT\(\*\)\s+FROM session_activity_segments sas/;
const SIZING_FAILURE_LOG = /sizing read failed/;
const SIZING_FAILURE_CAUSE_LOG = /reader unavailable/;

function flatten(chunks: string[][]): string[] {
  return chunks.flat();
}

test("ISS-6105: a session's estimate scales with metadata, events and token events", () => {
  const base = estimateSessionHydrationHeapBytes(cost("s"), LIST_SHAPE);
  assert.equal(base, 0, "a session with no rows and no metadata costs nothing");

  const metadataOnly = estimateSessionHydrationHeapBytes(
    cost("s", { metadataBytes: 1000 }),
    LIST_SHAPE
  );
  assert.equal(
    metadataOnly,
    Math.ceil(
      1000 *
        METADATA_HEAP_BYTES_PER_SOURCE_BYTE *
        HYDRATION_ASSEMBLY_HEAP_MULTIPLIER
    )
  );

  const eventsOnly = estimateSessionHydrationHeapBytes(
    cost("s", { eventRowCount: 10 }),
    LIST_SHAPE
  );
  assert.equal(
    eventsOnly,
    Math.ceil(10 * EVENT_ROW_HEAP_BYTES * HYDRATION_ASSEMBLY_HEAP_MULTIPLIER)
  );
});

test("ISS-6105: keeping the token-event cost blob raises the estimate for the same rows", () => {
  const rows = cost("s", { tokenEventRowCount: 100 });
  const listEstimate = estimateSessionHydrationHeapBytes(rows, LIST_SHAPE);
  const syncEstimate = estimateSessionHydrationHeapBytes(rows, SYNC_SHAPE);

  assert.equal(
    listEstimate,
    Math.ceil(
      100 * TOKEN_EVENT_ROW_HEAP_BYTES * HYDRATION_ASSEMBLY_HEAP_MULTIPLIER
    )
  );
  assert.equal(
    syncEstimate,
    Math.ceil(
      100 *
        (TOKEN_EVENT_ROW_HEAP_BYTES +
          TOKEN_EVENT_COST_SUMMARY_HEAP_BYTES_PER_ROW) *
        HYDRATION_ASSEMBLY_HEAP_MULTIPLIER
    )
  );
  assert.ok(
    syncEstimate > listEstimate,
    "ISS-6050 drops `cost_summary` from list reads, so the sync shape must cost more"
  );
});

test("ISS-6105: the full-data shape prices event payloads by SIZE, not by row count", () => {
  const rows = 200;
  const lightBlob = 64;
  const heavyBlob = 64 * 1024;
  const light = cost("light", {
    eventRowCount: rows,
    eventDataBytes: rows * lightBlob,
  });
  const heavy = cost("heavy", {
    eventRowCount: rows,
    eventDataBytes: rows * heavyBlob,
  });

  const lightEstimate = estimateSessionHydrationHeapBytes(light, FULL_SHAPE);
  const heavyEstimate = estimateSessionHydrationHeapBytes(heavy, FULL_SHAPE);
  const expected = (blob: number) =>
    Math.ceil(
      (rows * EVENT_ROW_HEAP_BYTES +
        rows * blob * EVENT_DATA_HEAP_BYTES_PER_SOURCE_BYTE) *
        HYDRATION_ASSEMBLY_HEAP_MULTIPLIER
    );

  assert.equal(lightEstimate, expected(lightBlob));
  assert.equal(heavyEstimate, expected(heavyBlob));
  assert.ok(
    heavyEstimate > 20 * lightEstimate,
    "the same row count with 1024x the payload must cost far more, not the same"
  );
  assert.ok(
    lightEstimate < SYNCED_SESSION_HYDRATION_HEAP_BUDGET_BYTES,
    "the light session still fits a chunk"
  );
  assert.ok(
    heavyEstimate > SYNCED_SESSION_HYDRATION_HEAP_BUDGET_BYTES,
    "13 MB of stored event payload exceeds the 48 MiB chunk budget once parsed — it must be recognised as over-budget"
  );
  assert.deepEqual(
    planSyncedSessionHydrationChunks(
      ["light", "heavy"],
      costMap([light, heavy]),
      FULL_SHAPE
    ),
    [["light"], ["heavy"]],
    "and identical row counts with different payloads must chunk differently"
  );
});

test("ISS-9865: an activity tiling is priced, so heavy-tiling sessions cannot pack as free", () => {
  const segments = 50_000;
  const tiled = cost("tiled", { activitySegmentRowCount: segments });

  assert.equal(
    estimateSessionHydrationHeapBytes(tiled, SYNC_SHAPE),
    Math.ceil(
      segments *
        ACTIVITY_SEGMENT_ROW_HEAP_BYTES *
        HYDRATION_ASSEMBLY_HEAP_MULTIPLIER
    ),
    "the tiling the hydration loads is a term of the estimate, not a free row set"
  );

  const ids = Array.from({ length: 12 }, (_, i) => `tiled-${i}`);
  const chunks = planSyncedSessionHydrationChunks(
    ids,
    costMap(ids.map((id) => cost(id, { activitySegmentRowCount: segments }))),
    SYNC_SHAPE
  );

  assert.deepEqual(
    chunks,
    ids.map((id) => [id]),
    "each heavy-tiling session takes a chunk of its own"
  );
  assert.deepEqual(flatten(chunks), ids, "and no id is lost isolating them");
});

test("ISS-9865: every shape sizes the tiling, because every hydration loads it", async () => {
  const statements: string[] = [];
  const reader = {
    read: (
      fn: (client: {
        $queryRawUnsafe: (sql: string) => Promise<unknown[]>;
      }) => unknown
    ) =>
      fn({
        $queryRawUnsafe: (sql: string) => {
          statements.push(sql);
          return Promise.resolve([
            {
              session_id: "s",
              metadata_bytes: 0,
              event_rows: 0,
              event_data_bytes: 0,
              token_event_rows: 0,
              activity_segment_rows: 7n,
            },
          ]);
        },
      }),
  } as unknown as DesktopPrisma;

  for (const shape of [LIST_SHAPE, SYNC_SHAPE, FULL_SHAPE]) {
    const costs = await loadSyncedSessionHydrationCosts(reader, ["s"], shape);
    assert.ok(
      ACTIVITY_SEGMENT_COUNT_SQL.test(statements.at(-1) ?? ""),
      "`selectBoundedActivitySegments` runs for every shape, so every shape must size it"
    );
    assert.equal(
      costs.get("s")?.activitySegmentRowCount,
      7,
      "the count reaches the cost record as a number, not a bigint"
    );
  }
});

test("ISS-6105: a shape that nulls events.data does not pay for the blob it never reads", () => {
  const rows = cost("s", { eventRowCount: 100, eventDataBytes: 100 * 64_000 });

  assert.equal(
    estimateSessionHydrationHeapBytes(rows, LIST_SHAPE),
    Math.ceil(100 * EVENT_ROW_HEAP_BYTES * HYDRATION_ASSEMBLY_HEAP_MULTIPLIER),
    "FEA-2038 nulls the blob in SQL for this shape, so it contributes nothing"
  );
  assert.ok(
    estimateSessionHydrationHeapBytes(rows, FULL_SHAPE) >
      estimateSessionHydrationHeapBytes(rows, LIST_SHAPE),
    "and the shape that does read it must cost more for the identical rows"
  );
});

test("ISS-6105: an unmeasured event-payload size is unknown only for the shape that reads it", () => {
  const unmeasured = cost("s", { eventRowCount: 100, eventDataBytes: null });

  assert.equal(
    estimateSessionHydrationHeapBytes(unmeasured, LIST_SHAPE),
    Math.ceil(100 * EVENT_ROW_HEAP_BYTES * HYDRATION_ASSEMBLY_HEAP_MULTIPLIER)
  );
  assert.equal(
    estimateSessionHydrationHeapBytes(unmeasured, FULL_SHAPE),
    UNKNOWN_SESSION_HYDRATION_HEAP_BYTES
  );
});

test("ISS-6105: a nonsense sizing count sizes the session at the WHOLE budget, never at zero", () => {
  for (const invalid of INVALID_SIZING_COUNTS) {
    const perField: Partial<Omit<SyncedSessionHydrationCost, "sessionId">>[] = [
      { metadataBytes: invalid },
      { eventRowCount: invalid },
      { tokenEventRowCount: invalid },
      { activitySegmentRowCount: invalid },
    ];
    for (const overrides of perField) {
      assert.equal(
        estimateSessionHydrationHeapBytes(cost("s", overrides), LIST_SHAPE),
        UNKNOWN_SESSION_HYDRATION_HEAP_BYTES,
        `${JSON.stringify(overrides)} must size at the whole budget, not at zero`
      );
    }
    assert.equal(
      estimateSessionHydrationHeapBytes(
        cost("s", { eventDataBytes: invalid }),
        FULL_SHAPE
      ),
      UNKNOWN_SESSION_HYDRATION_HEAP_BYTES,
      `eventDataBytes=${String(invalid)} must size at the whole budget for the shape that reads the payload`
    );
  }
});

test("ISS-6105: a session with a nonsense count is isolated rather than packed with its neighbours", () => {
  for (const invalid of INVALID_SIZING_COUNTS) {
    const ids = ["small-before", "corrupt", "small-after"];
    const chunks = planSyncedSessionHydrationChunks(
      ids,
      costMap([
        cost("small-before", { eventRowCount: 10 }),
        cost("corrupt", { eventRowCount: invalid }),
        cost("small-after", { eventRowCount: 10 }),
      ]),
      LIST_SHAPE
    );

    assert.deepEqual(
      chunks,
      [["small-before"], ["corrupt"], ["small-after"]],
      `a session sized from ${String(invalid)} must not share a chunk`
    );
    assert.deepEqual(flatten(chunks), ids, "and no id is lost isolating it");
  }
});

test("ISS-6105: the sizing read reports an unusable column as unknown, never as zero", async () => {
  const reader = {
    read: (
      fn: (client: { $queryRawUnsafe: () => Promise<unknown[]> }) => unknown
    ) =>
      fn({
        $queryRawUnsafe: () =>
          Promise.resolve([
            {
              session_id: "corrupt",
              metadata_bytes: -1,
              event_rows: Number.NaN,
              event_data_bytes: -5,
              token_event_rows: Number.POSITIVE_INFINITY,
              activity_segment_rows: -2,
            },
            {
              session_id: "null-columns",
              metadata_bytes: null,
              event_rows: null,
              event_data_bytes: null,
              token_event_rows: null,
              activity_segment_rows: null,
            },
            {
              session_id: "healthy",
              metadata_bytes: 0,
              event_rows: 10n,
              event_data_bytes: 4096n,
              token_event_rows: 0,
              activity_segment_rows: 12n,
            },
          ]),
      }),
  } as unknown as DesktopPrisma;

  const costs = await loadSyncedSessionHydrationCosts(
    reader,
    ["corrupt", "null-columns", "healthy"],
    FULL_SHAPE
  );

  assert.deepEqual(costs.get("corrupt"), {
    sessionId: "corrupt",
    metadataBytes: null,
    eventRowCount: null,
    eventDataBytes: null,
    tokenEventRowCount: null,
    activitySegmentRowCount: null,
  });
  assert.deepEqual(costs.get("null-columns"), {
    sessionId: "null-columns",
    metadataBytes: null,
    eventRowCount: null,
    eventDataBytes: null,
    tokenEventRowCount: null,
    activitySegmentRowCount: null,
  });
  assert.deepEqual(
    costs.get("healthy"),
    {
      sessionId: "healthy",
      metadataBytes: 0,
      eventRowCount: 10,
      eventDataBytes: 4096,
      tokenEventRowCount: 0,
      activitySegmentRowCount: 12,
    },
    "a genuine zero is a real count and stays a real count"
  );

  const ids = ["corrupt", "null-columns", "healthy"];
  const chunks = planSyncedSessionHydrationChunks(ids, costs, FULL_SHAPE);
  assert.deepEqual(
    chunks,
    [["corrupt"], ["null-columns"], ["healthy"]],
    "each unusable row takes a chunk of its own instead of packing as free"
  );
  assert.deepEqual(flatten(chunks), ids);
});

test("ISS-6105: the payload-size term is selected only for the shape that reads the payload", async () => {
  const statements: string[] = [];
  const reader = {
    read: (
      fn: (client: {
        $queryRawUnsafe: (sql: string) => Promise<unknown[]>;
      }) => unknown
    ) =>
      fn({
        $queryRawUnsafe: (sql: string) => {
          statements.push(sql);
          return Promise.resolve([
            {
              session_id: "s",
              metadata_bytes: 0,
              event_rows: 1,
              token_event_rows: 0,
              activity_segment_rows: 0,
            },
          ]);
        },
      }),
  } as unknown as DesktopPrisma;

  const listCosts = await loadSyncedSessionHydrationCosts(
    reader,
    ["s"],
    LIST_SHAPE
  );
  assert.equal(statements.length, 1);
  assert.ok(
    !EVENT_DATA_SUM_SQL.test(statements[0]),
    "the omitEventData shape does not pay a payload scan for a column it nulls"
  );
  assert.ok(
    METADATA_BYTES_SQL.test(statements[0]),
    "and metadata is still sized in BYTES, not in characters"
  );
  assert.equal(
    listCosts.get("s")?.eventDataBytes,
    null,
    "an unmeasured payload size is stored as unknown, not as a fabricated zero"
  );

  await loadSyncedSessionHydrationCosts(reader, ["s"], FULL_SHAPE);
  assert.equal(statements.length, 2);
  assert.ok(
    EVENT_DATA_SUM_SQL.test(statements[1]),
    "the shape that loads events.data sizes it from the summed blob length"
  );
});

test("ISS-6105: cheap sessions pack together, and the pack stops at the budget", () => {
  const quarterBudgetEvents = Math.floor(
    SYNCED_SESSION_HYDRATION_HEAP_BUDGET_BYTES /
      4 /
      (EVENT_ROW_HEAP_BYTES * HYDRATION_ASSEMBLY_HEAP_MULTIPLIER)
  );
  const ids = ["a", "b", "c", "d", "e", "f"];
  const chunks = planSyncedSessionHydrationChunks(
    ids,
    costMap(ids.map((id) => cost(id, { eventRowCount: quarterBudgetEvents }))),
    LIST_SHAPE
  );

  assert.deepEqual(chunks, [
    ["a", "b", "c", "d"],
    ["e", "f"],
  ]);
  assert.deepEqual(flatten(chunks), ids, "every id survives, in order");
});

test("ISS-6105: a session larger than the whole budget takes a chunk of its own and is never dropped", () => {
  const ids = ["small-before", "monster", "small-after"];
  const chunks = planSyncedSessionHydrationChunks(
    ids,
    costMap([
      cost("small-before", { eventRowCount: 10 }),
      cost("monster", {
        metadataBytes: 9_862_784,
        eventRowCount: 26_071,
        tokenEventRowCount: 22_001,
      }),
      cost("small-after", { eventRowCount: 10 }),
    ]),
    SYNC_SHAPE
  );

  assert.deepEqual(chunks, [["small-before"], ["monster"], ["small-after"]]);
  assert.deepEqual(
    flatten(chunks),
    ids,
    "an over-budget session is isolated, NEVER deferred or discarded"
  );
});

test("ISS-6105: a session the sizing read could not see is isolated rather than packed blind", () => {
  const ids = ["known", "unsized"];
  const chunks = planSyncedSessionHydrationChunks(
    ids,
    costMap([cost("known", { eventRowCount: 10 })]),
    LIST_SHAPE
  );

  assert.deepEqual(chunks, [["known"], ["unsized"]]);
  assert.equal(
    UNKNOWN_SESSION_HYDRATION_HEAP_BYTES,
    SYNCED_SESSION_HYDRATION_HEAP_BUDGET_BYTES,
    "an unknown session is sized at the whole budget — the conservative direction"
  );
});

test("ISS-6105: the count backstop still bounds a chunk of zero-cost sessions", () => {
  const ids = Array.from({ length: 450 }, (_, i) => `s${i}`);
  const chunks = planSyncedSessionHydrationChunks(
    ids,
    costMap(ids.map((id) => cost(id))),
    LIST_SHAPE,
    SYNCED_SESSION_HYDRATION_HEAP_BUDGET_BYTES,
    200
  );

  assert.deepEqual(
    chunks.map((chunk) => chunk.length),
    [200, 200, 50],
    "free sessions would otherwise pack unboundedly past the SQLite parameter ceiling"
  );
  assert.deepEqual(flatten(chunks), ids);
});

test("ISS-6105: an empty id list plans no chunks at all", () => {
  assert.deepEqual(
    planSyncedSessionHydrationChunks([], new Map(), LIST_SHAPE),
    []
  );
});

test("ISS-6105: a lone id plans exactly one chunk regardless of its size", () => {
  assert.deepEqual(
    planSyncedSessionHydrationChunks(
      ["only"],
      costMap([
        cost("only", { metadataBytes: 50_000_000, tokenEventRowCount: 90_000 }),
      ]),
      SYNC_SHAPE
    ),
    [["only"]]
  );
});

test("ISS-6105: a sizing-read failure degrades to fixed chunking and still returns every id", async () => {
  const ids = Array.from({ length: 450 }, (_, i) => `s${i}`);
  const logged: string[] = [];
  const failingPrisma = {
    read: () => Promise.reject(new Error("reader unavailable")),
  } as unknown as DesktopPrisma;

  const chunks = await planSyncedSessionHydration(
    failingPrisma,
    ids,
    { omitEventData: true },
    (message) => logged.push(message)
  );

  assert.deepEqual(
    chunks.flat(),
    ids,
    "every id survives the degrade, in order — a sizing failure costs memory, never a session"
  );
  assert.deepEqual(
    chunks.map((chunk) => chunk.length),
    [
      SYNCED_SESSION_HYDRATE_CHUNK_SIZE,
      SYNCED_SESSION_HYDRATE_CHUNK_SIZE,
      ids.length - 2 * SYNCED_SESSION_HYDRATE_CHUNK_SIZE,
    ],
    "the degrade is the pre-ISS-6105 fixed chunking, not an unbounded single chunk"
  );
  assert.equal(
    logged.length,
    1,
    "the degrade is surfaced, not swallowed silently"
  );
  assert.match(logged[0], SIZING_FAILURE_LOG);
  assert.match(logged[0], SIZING_FAILURE_CAUSE_LOG);
  assert.equal(
    logged[0],
    sizingDegradeMessage(ids.length, new Error("reader unavailable")),
    "the injected sink and the durable log must carry identical wording"
  );
});

test("ISS-6105: a multi-batch sizing sweep yields the loop and round-robins the readers", async () => {
  const events: string[] = [];
  let batch = 0;
  const prisma = {
    read: (
      fn: (client: { $queryRawUnsafe: () => Promise<unknown[]> }) => unknown
    ) => {
      const index = batch++;
      events.push(`read:${index}`);
      if (index === 0) {
        setImmediate(() => events.push("macrotask"));
      }
      return fn({ $queryRawUnsafe: () => Promise.resolve([]) });
    },
  } as unknown as DesktopPrisma;

  const ids = Array.from(
    { length: SYNCED_SESSION_HYDRATE_MAX_CHUNK_IDS + 1 },
    (_, i) => `s${i}`
  );
  await loadSyncedSessionHydrationCosts(prisma, ids, LIST_SHAPE);

  assert.deepEqual(
    events,
    ["read:0", "macrotask", "read:1"],
    "the loop must reach the check phase BETWEEN batches — without the yield the second statement runs first, on a microtask"
  );
  assert.equal(
    batch,
    2,
    "each batch takes its own prisma.read so the two pooled readers round-robin instead of one being pinned for the sweep"
  );
});

test("ISS-6105: a single-batch sizing sweep does not pay an idle loop turn", async () => {
  const events: string[] = [];
  const prisma = {
    read: (
      fn: (client: { $queryRawUnsafe: () => Promise<unknown[]> }) => unknown
    ) => {
      events.push("read");
      setImmediate(() => events.push("macrotask"));
      return fn({ $queryRawUnsafe: () => Promise.resolve([]) });
    },
  } as unknown as DesktopPrisma;

  await loadSyncedSessionHydrationCosts(prisma, ["only"], LIST_SHAPE);

  assert.deepEqual(
    events,
    ["read"],
    "the final batch must not yield — the sweep returns without an extra turn"
  );
});
