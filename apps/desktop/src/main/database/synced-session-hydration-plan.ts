import type { SyncedSessionLoadOptions } from "../agent-sync/agent-session-sync-source.js";
import { writePersistentLog } from "../logging/durable-log-sink.js";
import { yieldDbHostLoop } from "./db-host/yield-db-host-loop.js";
import type { DesktopPrisma } from "./prisma-client.js";
import { selectRowsByIds } from "./session-detail-mappers.js";

export type SyncedSessionHydrationCost = {
  sessionId: string;
  metadataBytes: number | null;
  eventRowCount: number | null;
  eventDataBytes: number | null;
  tokenEventRowCount: number | null;
  activitySegmentRowCount: number | null;
};

export type SyncedSessionHydrationShape = {
  omitEventData: boolean;
  omitTokenEventCostColumns: boolean;
};

export const METADATA_HEAP_BYTES_PER_SOURCE_BYTE = 3.5;

export const EVENT_ROW_HEAP_BYTES = 800;

export const EVENT_DATA_HEAP_BYTES_PER_SOURCE_BYTE = 3.5;

export const TOKEN_EVENT_ROW_HEAP_BYTES = 1200;

export const TOKEN_EVENT_COST_SUMMARY_HEAP_BYTES_PER_ROW = 3400;

export const ACTIVITY_SEGMENT_ROW_HEAP_BYTES = 300;

export const HYDRATION_ASSEMBLY_HEAP_MULTIPLIER = 1.75;

export const SYNCED_SESSION_HYDRATION_HEAP_BUDGET_BYTES = 48 * 1024 * 1024;

export const UNKNOWN_SESSION_HYDRATION_HEAP_BYTES =
  SYNCED_SESSION_HYDRATION_HEAP_BUDGET_BYTES;

export const SYNCED_SESSION_HYDRATE_MAX_CHUNK_IDS = 200;

function sizingTerm(value: number | null): number | null {
  if (value === null) {
    return null;
  }
  return Number.isFinite(value) && value >= 0 ? value : null;
}

export function estimateSessionHydrationHeapBytes(
  cost: SyncedSessionHydrationCost,
  shape: SyncedSessionHydrationShape
): number {
  const metadata = sizingTerm(cost.metadataBytes);
  const events = sizingTerm(cost.eventRowCount);
  const tokenEvents = sizingTerm(cost.tokenEventRowCount);
  const activitySegments = sizingTerm(cost.activitySegmentRowCount);
  const eventData = shape.omitEventData ? 0 : sizingTerm(cost.eventDataBytes);
  if (
    metadata === null ||
    events === null ||
    tokenEvents === null ||
    activitySegments === null ||
    eventData === null
  ) {
    return UNKNOWN_SESSION_HYDRATION_HEAP_BYTES;
  }
  const eventBytes =
    events * EVENT_ROW_HEAP_BYTES +
    eventData * EVENT_DATA_HEAP_BYTES_PER_SOURCE_BYTE;
  const tokenEventBytes =
    tokenEvents *
    (TOKEN_EVENT_ROW_HEAP_BYTES +
      (shape.omitTokenEventCostColumns
        ? 0
        : TOKEN_EVENT_COST_SUMMARY_HEAP_BYTES_PER_ROW));
  const raw =
    metadata * METADATA_HEAP_BYTES_PER_SOURCE_BYTE +
    eventBytes +
    tokenEventBytes +
    activitySegments * ACTIVITY_SEGMENT_ROW_HEAP_BYTES;
  return Math.ceil(raw * HYDRATION_ASSEMBLY_HEAP_MULTIPLIER);
}

export function planSyncedSessionHydrationChunks(
  ids: readonly string[],
  costs: ReadonlyMap<string, SyncedSessionHydrationCost>,
  shape: SyncedSessionHydrationShape,
  budgetBytes: number = SYNCED_SESSION_HYDRATION_HEAP_BUDGET_BYTES,
  maxChunkIds: number = SYNCED_SESSION_HYDRATE_MAX_CHUNK_IDS
): string[][] {
  if (ids.length === 0) {
    return [];
  }
  const budget = Math.max(1, budgetBytes);
  const idCeiling = Math.max(1, maxChunkIds);
  const chunks: string[][] = [];
  let current: string[] = [];
  let currentBytes = 0;
  for (const id of ids) {
    const cost = costs.get(id);
    const bytes = cost
      ? estimateSessionHydrationHeapBytes(cost, shape)
      : UNKNOWN_SESSION_HYDRATION_HEAP_BYTES;
    const wouldExceedBudget =
      current.length > 0 && currentBytes + bytes > budget;
    const wouldExceedCount = current.length >= idCeiling;
    if (wouldExceedBudget || wouldExceedCount) {
      chunks.push(current);
      current = [];
      currentBytes = 0;
    }
    current.push(id);
    currentBytes += bytes;
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

type SizingRow = {
  session_id: string;
  metadata_bytes: number | bigint | null;
  event_rows: number | bigint | null;
  event_data_bytes?: number | bigint | null;
  token_event_rows: number | bigint | null;
  activity_segment_rows: number | bigint | null;
};

const HYDRATION_SIZING_LOG_SCOPE = "sync-source";

function toSizingCount(
  value: number | bigint | null,
  sessionId: string,
  fieldName: string
): number | null {
  const numeric = typeof value === "bigint" ? Number(value) : value;
  if (numeric !== null && Number.isFinite(numeric) && numeric >= 0) {
    return numeric;
  }
  writePersistentLog(
    "warn",
    HYDRATION_SIZING_LOG_SCOPE,
    `Degraded invalid ${fieldName} to unknown for session ${sessionId} (raw=${String(value)}); the hydration planner sizes that session at the whole heap budget instead of packing it as free`
  );
  return null;
}

export async function loadSyncedSessionHydrationCosts(
  prisma: DesktopPrisma,
  ids: string[],
  shape: SyncedSessionHydrationShape
): Promise<Map<string, SyncedSessionHydrationCost>> {
  const measureEventDataBytes = !shape.omitEventData;
  const eventDataBytesTerm = measureEventDataBytes
    ? `(
          SELECT COALESCE(SUM(LENGTH(CAST(e2.data AS BLOB))), 0)
          FROM events e2
          WHERE e2.session_id = s.id
        ) AS event_data_bytes,`
    : "";
  const costs = new Map<string, SyncedSessionHydrationCost>();
  if (ids.length === 0) {
    return costs;
  }
  const batches = chunkIds(ids, SYNCED_SESSION_HYDRATE_MAX_CHUNK_IDS);
  for (let i = 0; i < batches.length; i++) {
    const rows = await prisma.read((reader) =>
      selectRowsByIds<SizingRow>(
        reader,
        `
      SELECT
        s.id AS session_id,
        COALESCE(LENGTH(CAST(s.metadata AS BLOB)), 0) AS metadata_bytes,
        (SELECT COUNT(*) FROM events e WHERE e.session_id = s.id) AS event_rows,
        ${eventDataBytesTerm}
        (
          SELECT COUNT(*)
          FROM token_events te
          WHERE te.session_id = s.id
        ) AS token_event_rows,
        (
          SELECT COUNT(*)
          FROM session_activity_segments sas
          WHERE sas.session_id = s.id
        ) AS activity_segment_rows
      FROM sessions s
      WHERE s.id IN (__IDS__)
    `,
        batches[i]
      )
    );
    for (const row of rows) {
      costs.set(row.session_id, {
        sessionId: row.session_id,
        metadataBytes: toSizingCount(
          row.metadata_bytes,
          row.session_id,
          "metadata_bytes"
        ),
        eventRowCount: toSizingCount(
          row.event_rows,
          row.session_id,
          "event_rows"
        ),
        eventDataBytes: measureEventDataBytes
          ? toSizingCount(
              row.event_data_bytes ?? null,
              row.session_id,
              "event_data_bytes"
            )
          : null,
        tokenEventRowCount: toSizingCount(
          row.token_event_rows,
          row.session_id,
          "token_event_rows"
        ),
        activitySegmentRowCount: toSizingCount(
          row.activity_segment_rows,
          row.session_id,
          "activity_segment_rows"
        ),
      });
    }
    if (i < batches.length - 1) {
      await yieldDbHostLoop();
    }
  }
  return costs;
}

export const SYNCED_SESSION_HYDRATE_CHUNK_SIZE = 200;

export function chunkIds(ids: string[], size: number): string[][] {
  if (ids.length <= size) {
    return [ids];
  }
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += size) {
    chunks.push(ids.slice(i, i + size));
  }
  return chunks;
}

export async function planSyncedSessionHydration(
  prisma: DesktopPrisma,
  ids: string[],
  options: SyncedSessionLoadOptions | undefined,
  log: (message: string) => void,
  writeDurableLog: DurableLogWriter = writePersistentLog
): Promise<string[][]> {
  const shape: SyncedSessionHydrationShape = {
    omitEventData: options?.omitEventData === true,
    omitTokenEventCostColumns: options?.omitTokenEventCostColumns === true,
  };
  try {
    const costs = await loadSyncedSessionHydrationCosts(prisma, ids, shape);
    return planSyncedSessionHydrationChunks(ids, costs, shape);
  } catch (error) {
    const message = sizingDegradeMessage(ids.length, error);
    log(message);
    writeDurableLog("warn", HYDRATION_SIZING_LOG_SCOPE, message);
    return chunkIds(ids, SYNCED_SESSION_HYDRATE_CHUNK_SIZE);
  }
}

export function sizingDegradeMessage(idCount: number, error: unknown): string {
  return `sync-source: hydration sizing read failed for ${idCount} session(s); falling back to fixed ${SYNCED_SESSION_HYDRATE_CHUNK_SIZE}-id chunks: ${
    error instanceof Error ? error.message : String(error)
  }`;
}

export type DurableLogWriter = typeof writePersistentLog;
