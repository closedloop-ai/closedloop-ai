import { AttributionRelationshipKind } from "@repo/api/src/types/attribution-evidence";
import type { DocumentCostWindow } from "@repo/api/src/types/document-costs";
import {
  DOCUMENT_METRIC_TREND_DAYS,
  documentMetricTrendStart,
} from "@repo/api/src/types/document-list-summary";
import { Prisma, withDb } from "@repo/database";
import { qualifiesForAllocationRecipient } from "@repo/lib/attribution/classify-operation";
import { MICROS_PER_USD } from "@/app/agent-sessions/service/attribution/session-allocation-inputs";
import { receiptBoundEvidenceSql } from "@/app/agent-sessions/service/evidence-provenance";
import {
  costCoverageSummaryOf,
  type DocumentCostCoverageSummary,
} from "./document-cost-coverage";

type CensusRow = {
  documentCount: number;
  measuredDocumentCount: number;
  measuredMicros: number | null;
  medianMicros: number | null;
};

type DailyCensusRow = CensusRow & { day: number };

type WindowCensusRow = CensusRow & {
  foreignWriterCount: number;
  foreignPointerCount: number;
};

export async function readScopedCostCensus(
  organizationId: string,
  populationSql: Prisma.Sql,
  window: DocumentCostWindow
): Promise<{
  summary: DocumentCostCoverageSummary;
  foreignWriterCount: number;
  foreignPointerCount: number;
}> {
  const rows = await withDb((db) =>
    db.$queryRaw<WindowCensusRow[]>(Prisma.sql`
      WITH ${recipientSessionCte(organizationId, populationSql)},
      session_cost AS (
        SELECT
          rs.document_id,
          rs.logical_id,
          BOOL_OR(rs.stored) AS stored,
          ${shareMicros} AS micros,
          ${shareUnpriced} AS unpriced
        FROM recipient_session rs
        LEFT JOIN agent_session_allocation_shares s
          ON s.organization_id = ${organizationId}::uuid
         AND s.session_artifact_id = rs.session_id
         AND s.recipient_artifact_id = rs.document_id
         ${windowBounds(window)}
        GROUP BY 1, 2
      ),
      document_cost AS (
        ${documentCostSelect(
          Prisma.sql`session_cost sc ON sc.document_id = p.id`,
          false
        )}
      )
      ${censusSelect},
        (SELECT COUNT(*) FROM foreign_writer)::int AS "foreignWriterCount",
        (SELECT COUNT(*) FROM foreign_pointer)::int AS "foreignPointerCount"
      FROM document_cost
    `)
  );
  return {
    summary: censusSummary(rows[0]),
    foreignWriterCount: rows[0]?.foreignWriterCount ?? 0,
    foreignPointerCount: rows[0]?.foreignPointerCount ?? 0,
  };
}

export async function readScopedCostDailyCensus(
  organizationId: string,
  populationSql: Prisma.Sql,
  now: Date
): Promise<DocumentCostCoverageSummary[]> {
  const trendStart = documentMetricTrendStart(now).toISOString();
  const rows = await withDb((db) =>
    db.$queryRaw<DailyCensusRow[]>(Prisma.sql`
      WITH ${recipientSessionCte(organizationId, populationSql)},
      day AS (
        SELECT generate_series(0, ${DOCUMENT_METRIC_TREND_DAYS - 1})::int AS day
      ),
      share_day AS (
        SELECT
          rs.document_id,
          rs.logical_id,
          ${dayIndex(trendStart)} AS day,
          ${shareMicros} AS micros,
          ${shareUnpriced} AS unpriced
        FROM recipient_session rs
        JOIN agent_session_allocation_shares s
          ON s.organization_id = ${organizationId}::uuid
         AND s.session_artifact_id = rs.session_id
         AND s.recipient_artifact_id = rs.document_id
         AND s.bucket_start >= ${trendStart}::timestamp
         AND s.bucket_start < ${now.toISOString()}::timestamp
        GROUP BY 1, 2, 3
      ),
      logical_session AS (
        SELECT document_id, logical_id, BOOL_OR(stored) AS stored
        FROM recipient_session
        GROUP BY 1, 2
      ),
      session_day AS (
        SELECT
          ls.document_id,
          ls.logical_id,
          d.day,
          ls.stored,
          COALESCE(sd.micros, 0) AS micros,
          COALESCE(sd.unpriced, FALSE) AS unpriced
        FROM logical_session ls
        CROSS JOIN day d
        LEFT JOIN share_day sd
          ON sd.logical_id = ls.logical_id
         AND sd.document_id = ls.document_id
         AND sd.day = d.day
      ),
      document_cost AS (
        ${documentCostSelect(
          Prisma.sql`session_day sc ON sc.document_id = p.id AND sc.day = d.day`,
          true
        )}
      )
      ${censusSelect}, day
      FROM document_cost
      GROUP BY day
      ORDER BY day
    `)
  );
  const byDay = new Map(rows.map((row) => [row.day, row]));
  return Array.from({ length: DOCUMENT_METRIC_TREND_DAYS }, (_, day) =>
    censusSummary(byDay.get(day))
  );
}

function recipientSessionCte(
  organizationId: string,
  populationSql: Prisma.Sql
): Prisma.Sql {
  return Prisma.sql`
    population AS (
      SELECT c.id FROM (${populationSql}) c
    ),
    writer AS (
      SELECT DISTINCT e.target_artifact_id AS document_id,
                      e.agent_session_id AS writer_id
      FROM agent_session_operation_evidence e
      JOIN population p ON p.id = e.target_artifact_id
      WHERE e.organization_id = ${organizationId}::uuid
        AND e.relationship_kind = ANY(${[
          ...ALLOCATION_RECIPIENT_RELATIONSHIP_KINDS,
        ]}::text[])
        AND ${receiptBoundEvidenceSql()}
    ),
    logical AS (
      SELECT w.document_id,
             w.writer_id,
             COALESCE(wd.canonical_copy_id, wd.artifact_id) AS logical_id
      FROM writer w
      JOIN session_detail wd
        ON wd.artifact_id = w.writer_id
       AND wd.organization_id = ${organizationId}::uuid
    ),
    foreign_writer AS (
      SELECT w.writer_id
      FROM writer w
      JOIN session_detail fd
        ON fd.artifact_id = w.writer_id
       AND fd.organization_id <> ${organizationId}::uuid
    ),
    foreign_pointer AS (
      SELECT w.writer_id
      FROM writer w
      JOIN session_detail wd
        ON wd.artifact_id = w.writer_id
       AND wd.organization_id = ${organizationId}::uuid
      JOIN session_detail fd
        ON fd.artifact_id = wd.canonical_copy_id
       AND fd.organization_id <> ${organizationId}::uuid
      UNION ALL
      SELECT l.writer_id
      FROM logical l
      JOIN session_detail fd
        ON fd.canonical_copy_id = l.logical_id
       AND fd.organization_id <> ${organizationId}::uuid
    ),
    copy AS (
      SELECT l.document_id, l.writer_id, l.logical_id,
             c.artifact_id AS session_id
      FROM logical l
      JOIN session_detail c
        ON c.artifact_id = l.logical_id
       AND c.canonical_copy_id IS NULL
       AND c.organization_id = ${organizationId}::uuid
      UNION
      SELECT l.document_id, l.writer_id, l.logical_id,
             c.artifact_id AS session_id
      FROM logical l
      JOIN session_detail c
        ON c.canonical_copy_id = l.logical_id
       AND c.organization_id = ${organizationId}::uuid
    ),
    usage_copy AS (
      SELECT cp.document_id, cp.writer_id, cp.logical_id, cp.session_id
      FROM copy cp
      WHERE EXISTS (
        SELECT 1 FROM agent_session_token_events te
        WHERE te.agent_session_id = cp.session_id
      )
    ),
    stored AS (
      SELECT a.session_artifact_id
      FROM agent_session_allocations a
      WHERE a.organization_id = ${organizationId}::uuid
    ),
    recipient_session AS (
      SELECT ws.document_id,
             ws.logical_id,
             ws.session_id,
             (st.session_artifact_id IS NOT NULL) AS stored
      FROM (
        SELECT document_id, logical_id, session_id FROM usage_copy
        UNION
        SELECT l.document_id, l.logical_id, l.writer_id AS session_id
        FROM logical l
        WHERE NOT EXISTS (
          SELECT 1 FROM usage_copy uc
          WHERE uc.document_id = l.document_id AND uc.writer_id = l.writer_id
        )
      ) ws
      LEFT JOIN stored st ON st.session_artifact_id = ws.session_id
    )`;
}

function documentCostSelect(
  sessionCost: Prisma.Sql,
  perDay: boolean
): Prisma.Sql {
  const day = perDay ? Prisma.sql`d.day,` : Prisma.empty;
  return Prisma.sql`
    SELECT p.id AS document_id,
           ${day}
           CASE
             WHEN COUNT(sc.logical_id) = 0 THEN NULL
             WHEN BOOL_OR(NOT sc.stored OR sc.unpriced) THEN NULL
             ELSE SUM(sc.micros)
           END AS micros
    FROM population p
    ${perDay ? Prisma.sql`CROSS JOIN day d` : Prisma.empty}
    LEFT JOIN ${sessionCost}
    GROUP BY 1${perDay ? Prisma.sql`, 2` : Prisma.empty}`;
}

function windowBounds(window: DocumentCostWindow): Prisma.Sql {
  return Prisma.join(
    [
      window.startDate
        ? Prisma.sql`AND s.bucket_start >= date_trunc('day', ${window.startDate}::timestamp)`
        : Prisma.empty,
      window.endDate
        ? Prisma.sql`AND s.bucket_start < ${window.endDate}::timestamp`
        : Prisma.empty,
    ],
    " "
  );
}

function dayIndex(trendStart: string): Prisma.Sql {
  return Prisma.sql`FLOOR(
    EXTRACT(EPOCH FROM (s.bucket_start - ${trendStart}::timestamp)) / 86400
  )::int`;
}

function censusSummary(
  row: CensusRow | undefined
): DocumentCostCoverageSummary {
  return costCoverageSummaryOf({
    documentCount: row?.documentCount ?? 0,
    measuredDocumentCount: row?.measuredDocumentCount ?? 0,
    measuredTotal: (row?.measuredMicros ?? 0) / MICROS_PER_USD,
    measuredMedian:
      row?.medianMicros === null || row?.medianMicros === undefined
        ? null
        : row.medianMicros / MICROS_PER_USD,
  });
}

const shareMicros = Prisma.sql`COALESCE(SUM(
  COALESCE(s.proven_cost_micros, 0) + COALESCE(s.estimated_cost_micros, 0)
), 0)`;

const shareUnpriced = Prisma.sql`COALESCE(BOOL_OR(
  (s.proven_tokens > 0 AND s.proven_cost_micros IS NULL)
  OR (s.estimated_tokens > 0 AND s.estimated_cost_micros IS NULL)
), FALSE)`;

const ALLOCATION_RECIPIENT_RELATIONSHIP_KINDS = Object.values(
  AttributionRelationshipKind
).filter(qualifiesForAllocationRecipient);

const censusSelect = Prisma.sql`
  SELECT
    COUNT(*)::int AS "documentCount",
    COUNT(micros)::int AS "measuredDocumentCount",
    SUM(micros)::float8 AS "measuredMicros",
    percentile_cont(0.5) WITHIN GROUP (ORDER BY micros)::float8 AS "medianMicros"`;
