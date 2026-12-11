import { ERROR_EVENT_TERMS } from "@repo/api/src/agent-session-events";
import { MAX_SYNCED_ACTIVITY_SEGMENTS } from "@repo/api/src/types/agent-session";
import type { SessionEventCounts } from "../agent-sync/agent-session-sync-source.js";
import { toolInvocationPredicate } from "./db-helpers.js";
import { yieldDbHostLoop } from "./db-host/yield-db-host-loop.js";
import type { SqliteEventRow } from "./db-row-types.js";
import type {
  DesktopPrismaReadClient,
  DesktopPrismaReader,
} from "./prisma-client.js";
import { selectRowsByIds } from "./session-detail-mappers.js";

export function resolveEventRowFetchLimit(
  eventRowCap?: number
): number | undefined {
  if (
    eventRowCap === undefined ||
    !Number.isInteger(eventRowCap) ||
    eventRowCap < 0
  ) {
    return undefined;
  }
  return eventRowCap + 1;
}

export async function selectEventRows(
  reader: DesktopPrismaReadClient,
  ids: string[],
  eventDataColumn: string,
  eventRowCap?: number
): Promise<SqliteEventRow[]> {
  const projection = eventRowProjection(eventDataColumn);
  const fetchLimit = resolveEventRowFetchLimit(eventRowCap);
  if (fetchLimit === undefined) {
    return selectRowsByIds<SqliteEventRow>(
      reader,
      `
      SELECT${projection}
      FROM events
      WHERE session_id IN (__IDS__)
      ORDER BY session_id ASC, created_at ASC, id ASC
    `,
      ids
    );
  }
  const rows: SqliteEventRow[] = [];
  for (const sessionId of ids) {
    const sessionRows = await selectRowsByIds<SqliteEventRow>(
      reader,
      `
      SELECT${projection}
      FROM events
      WHERE session_id IN (__IDS__)
      ORDER BY created_at ASC, id ASC
      LIMIT ${fetchLimit}
    `,
      [sessionId]
    );
    for (const row of sessionRows) {
      rows.push(row);
    }
  }
  return rows;
}

export type SyncedSegmentQueryRow = {
  sessionId: string;
  phase: string;
  startMs: bigint;
  endMs: bigint;
  confidence: number;
  evidenceLayers: unknown;
  version: number;
  workItemRef: string | null;
  subagentId: string | null;
};

export const ACTIVITY_SEGMENT_SYNC_MAX_ROWS = 50_000;

export const ACTIVITY_SEGMENT_PAGE_SIZE = MAX_SYNCED_ACTIVITY_SEGMENTS;

export const ACTIVITY_SEGMENT_ABSOLUTE_CEILING = 500_000;

export type BoundedActivitySegments = {
  rows: SyncedSegmentQueryRow[];
  overflowedSessionIds: ReadonlySet<string>;
};

type PagedSessionSegments = {
  rows: SyncedSegmentQueryRow[];
  overflowed: boolean;
};

export type ActivitySegmentReadBounds = {
  pagingThreshold: number;
  pageSize: number;
  absoluteCeiling: number;
};

const DEFAULT_ACTIVITY_SEGMENT_READ_BOUNDS: ActivitySegmentReadBounds = {
  pagingThreshold: ACTIVITY_SEGMENT_SYNC_MAX_ROWS,
  pageSize: ACTIVITY_SEGMENT_PAGE_SIZE,
  absoluteCeiling: ACTIVITY_SEGMENT_ABSOLUTE_CEILING,
};

const ACTIVITY_SEGMENT_SYNC_SELECT = {
  sessionId: true,
  phase: true,
  startMs: true,
  endMs: true,
  confidence: true,
  evidenceLayers: true,
  version: true,
  workItemRef: true,
  subagentId: true,
} as const;

export async function selectBoundedActivitySegments(
  reader: DesktopPrismaReadClient,
  ids: string[],
  bounds: ActivitySegmentReadBounds | undefined = undefined
): Promise<BoundedActivitySegments> {
  const readBounds = bounds ?? DEFAULT_ACTIVITY_SEGMENT_READ_BOUNDS;
  if (ids.length === 0) {
    return { rows: [], overflowedSessionIds: new Set() };
  }
  const overflowedSessionIds = new Set<string>();
  const rowsBySessionId = await reader.$transaction(async (tx) => {
    const aboveCeiling = await selectOverCeilingSessionIds(
      tx,
      ids,
      readBounds.pagingThreshold
    );
    const withinCeiling = ids.filter((id) => !aboveCeiling.has(id));
    const grouped = new Map<string, SyncedSegmentQueryRow[]>();
    if (withinCeiling.length > 0) {
      const batched = await tx.sessionActivitySegment.findMany({
        where: { sessionId: { in: withinCeiling } },
        select: ACTIVITY_SEGMENT_SYNC_SELECT,
        orderBy: [{ sessionId: "asc" }, { startMs: "asc" }],
      });
      for (const row of batched) {
        const existing = grouped.get(row.sessionId);
        if (existing) {
          existing.push(row);
        } else {
          grouped.set(row.sessionId, [row]);
        }
      }
    }
    for (const sessionId of aboveCeiling) {
      const paged = await pageSessionSegments(tx, sessionId, readBounds);
      if (paged.overflowed) {
        overflowedSessionIds.add(sessionId);
        continue;
      }
      grouped.set(sessionId, paged.rows);
    }
    return grouped;
  });
  const segmentRows: SyncedSegmentQueryRow[] = [];
  for (const id of ids) {
    const rows = rowsBySessionId.get(id);
    if (!rows) {
      continue;
    }
    for (const row of rows) {
      segmentRows.push(row);
    }
  }
  return { rows: segmentRows, overflowedSessionIds };
}

export async function selectSessionEventCounts(
  reader: DesktopPrismaReader,
  ids: string[]
): Promise<Map<string, SessionEventCounts>> {
  const counts = new Map<string, SessionEventCounts>();
  if (ids.length === 0) {
    return counts;
  }
  const errorPredicate = ERROR_EVENT_TERMS.map(
    (term) => `event_type LIKE '%${term}%'`
  ).join(" OR ");
  const rows = await selectRowsByIds<SessionEventCountRow>(
    reader,
    `
      SELECT
        session_id,
        SUM(CASE WHEN ${toolInvocationPredicate("tool_name")} THEN 1 ELSE 0 END) AS tool_use_count,
        SUM(CASE WHEN ${errorPredicate} THEN 1 ELSE 0 END) AS error_count
      FROM events
      WHERE session_id IN (__IDS__)
      GROUP BY session_id
    `,
    ids
  );
  for (const row of rows) {
    counts.set(row.session_id, {
      toolUseCount: Number(row.tool_use_count ?? 0),
      errorCount: Number(row.error_count ?? 0),
    });
  }
  return counts;
}

type SessionEventCountRow = {
  session_id: string;
  tool_use_count: number | bigint | null;
  error_count: number | bigint | null;
};

async function selectOverCeilingSessionIds(
  tx: DesktopPrismaReader,
  ids: string[],
  pagingThreshold: number
): Promise<Set<string>> {
  const offset = Math.max(0, Math.trunc(pagingThreshold));
  const rows = await tx.$queryRawUnsafe<{ session_id: string }[]>(
    `
      WITH ids(session_id) AS (SELECT value FROM json_each($1))
      SELECT i.session_id AS session_id
      FROM ids i
      WHERE (
        SELECT s.id
        FROM session_activity_segments s
        WHERE s.session_id = i.session_id
        ORDER BY s.start_ms
        LIMIT 1 OFFSET ${offset}
      ) IS NOT NULL
    `,
    JSON.stringify(ids)
  );
  return new Set(rows.map((row) => row.session_id));
}

export function eventRowProjection(eventDataColumn: string): string {
  return `
        id,
        session_id,
        agent_id,
        event_type,
        tool_name,
        summary,
        ${eventDataColumn},
        created_at`;
}

async function pageSessionSegments(
  tx: DesktopPrismaReader,
  sessionId: string,
  bounds: ActivitySegmentReadBounds
): Promise<PagedSessionSegments> {
  const pagedSelect = { ...ACTIVITY_SEGMENT_SYNC_SELECT, id: true };
  let rows: SyncedSegmentQueryRow[] = [];
  let cursorStartMs: bigint | undefined;
  let cursorId: string | undefined;
  for (;;) {
    const take = Math.min(
      bounds.pageSize,
      bounds.absoluteCeiling - rows.length + 1
    );
    const page = await tx.sessionActivitySegment.findMany({
      where: {
        sessionId,
        ...(cursorStartMs === undefined
          ? {}
          : {
              OR: [
                { startMs: { gt: cursorStartMs } },
                {
                  AND: [{ startMs: cursorStartMs }, { id: { gt: cursorId! } }],
                },
              ],
            }),
      },
      select: pagedSelect,
      orderBy: [{ startMs: "asc" }, { id: "asc" }],
      take,
    });
    for (const row of page) {
      rows.push(row);
    }
    if (rows.length > bounds.absoluteCeiling) {
      rows = [];
      return { rows, overflowed: true };
    }
    if (page.length < take) {
      break;
    }
    const last = page.at(-1)!;
    cursorStartMs = last.startMs;
    cursorId = last.id;
    await yieldDbHostLoop();
  }
  return { rows, overflowed: false };
}
