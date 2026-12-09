import type { DocumentCostWindow } from "@repo/api/src/types/document-costs";
import {
  DOCUMENT_METRIC_TREND_DAYS,
  documentMetricTrendStart,
} from "@repo/api/src/types/document-list-summary";
import { Prisma, withDb } from "@repo/database";
import { MICROS_PER_USD } from "@/app/agent-sessions/service/attribution/session-allocation-inputs";
import { mapWithDbConcurrency } from "@/lib/db-fanout";
import { chunkQueryIds } from "@/lib/session-pr-links-chunking";
import type { SessionShares, WindowShares } from "./document-cost-allocation";

const EXISTENCE_SLOT = -1;

type ShareRow = {
  sessionId: string;
  recipientId: string | null;
  slot: number;
  micros: number;
  unpriced: boolean;
};

export async function readStoredSessionShares(
  organizationId: string,
  sessionIds: readonly string[],
  recipientIds: readonly string[],
  window: DocumentCostWindow,
  now: Date
): Promise<SessionShares> {
  const trendStart = documentMetricTrendStart(now);
  const rows = await mapWithDbConcurrency(chunkQueryIds(sessionIds), (chunk) =>
    readShareRows(organizationId, chunk, recipientIds, window, trendStart, now)
  );
  const shares: SessionShares = new Map();
  const flat = rows.flat();
  for (const row of flat) {
    if (row.slot === EXISTENCE_SLOT) {
      shares.set(row.sessionId, emptyWindows());
    }
  }
  for (const row of flat) {
    place(shares, row);
  }
  return shares;
}

async function readShareRows(
  organizationId: string,
  sessionIds: string[],
  recipientIds: readonly string[],
  window: DocumentCostWindow,
  trendStart: Date,
  now: Date
): Promise<ShareRow[]> {
  const start = window.startDate
    ? Prisma.sql`AND s.bucket_start >= date_trunc('day', ${window.startDate}::timestamp)`
    : Prisma.empty;
  const end = window.endDate
    ? Prisma.sql`AND s.bucket_start < ${window.endDate}::timestamp`
    : Prisma.empty;
  const shareColumns = Prisma.sql`
    s.session_artifact_id::text AS "sessionId",
    s.recipient_artifact_id::text AS "recipientId",
    SUM(
      COALESCE(s.proven_cost_micros, 0) + COALESCE(s.estimated_cost_micros, 0)
    )::float8 AS micros,
    BOOL_OR(
      (s.proven_tokens > 0 AND s.proven_cost_micros IS NULL)
      OR (s.estimated_tokens > 0 AND s.estimated_cost_micros IS NULL)
    ) AS unpriced`;
  return await withDb((db) =>
    db.$queryRaw<ShareRow[]>(Prisma.sql`
      WITH stored AS (
        SELECT session_artifact_id
        FROM agent_session_allocations
        WHERE organization_id = ${organizationId}::uuid
          AND session_artifact_id = ANY(${sessionIds}::uuid[])
      )
      SELECT
        session_artifact_id::text AS "sessionId",
        NULL::text AS "recipientId",
        0::float8 AS micros,
        FALSE AS unpriced,
        ${EXISTENCE_SLOT}::int AS slot
      FROM stored
      UNION ALL
      SELECT ${shareColumns}, 0::int AS slot
      FROM agent_session_allocation_shares s
      WHERE s.organization_id = ${organizationId}::uuid
        AND s.session_artifact_id IN (SELECT session_artifact_id FROM stored)
        AND s.recipient_artifact_id = ANY(${[...recipientIds]}::uuid[])
        ${start}
        ${end}
      GROUP BY 1, 2
      UNION ALL
      SELECT ${shareColumns},
        (FLOOR(EXTRACT(EPOCH FROM (s.bucket_start - ${trendStart.toISOString()}::timestamp)) / 86400)::int + 1) AS slot
      FROM agent_session_allocation_shares s
      WHERE s.organization_id = ${organizationId}::uuid
        AND s.session_artifact_id IN (SELECT session_artifact_id FROM stored)
        AND s.recipient_artifact_id = ANY(${[...recipientIds]}::uuid[])
        AND s.bucket_start >= ${trendStart.toISOString()}::timestamp
        AND s.bucket_start < ${now.toISOString()}::timestamp
      GROUP BY 1, 2, 5
    `)
  );
}

function place(shares: SessionShares, row: ShareRow) {
  const target = shares.get(row.sessionId)?.[row.slot];
  if (!target || row.recipientId === null) {
    return;
  }
  target.set(
    row.recipientId,
    row.unpriced ? null : row.micros / MICROS_PER_USD
  );
}

function emptyWindows(): WindowShares[] {
  return Array.from(
    { length: 1 + DOCUMENT_METRIC_TREND_DAYS },
    () => new Map()
  );
}
