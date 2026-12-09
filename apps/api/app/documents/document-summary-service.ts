import { AttributionRelationshipKind } from "@repo/api/src/types/attribution-evidence";
import { normalizeDocumentType } from "@repo/api/src/types/document";
import {
  DOCUMENT_METRIC_TREND_DAYS,
  DOCUMENT_SUMMARY_WINDOW_DAYS,
  type DocumentListSummary,
  type DocumentSummaryTrendlines,
  documentMetricTrendStart,
} from "@repo/api/src/types/document-list-summary";
import {
  type Result,
  Result as ResultHelpers,
} from "@repo/api/src/types/result";
import { Prisma, withDb } from "@repo/database";
import { refusingOnSnapshotTimeout } from "./document-list-offset-read";
import { resolveDocumentListRecencyDays } from "./document-list-query";
import {
  compileDocumentMetricList,
  type DocumentMetricCompileError,
  metricScopeHasCustomFieldDimension,
} from "./document-metric-list-compile";
import type { DocumentMetricScopeQuery } from "./document-metric-scope";

export const documentSummaryService = {
  async summarizeScope(
    query: DocumentMetricScopeQuery,
    userId: string,
    windowDays: number = DOCUMENT_SUMMARY_WINDOW_DAYS
  ): Promise<Result<DocumentListSummary, DocumentMetricCompileError>> {
    const now = new Date();
    const read = () => summarizeInSnapshot(query, userId, now, windowDays);
    return metricScopeHasCustomFieldDimension(query)
      ? await refusingOnSnapshotTimeout(read)
      : await read();
  },
};

async function summarizeInSnapshot(
  query: DocumentMetricScopeQuery,
  userId: string,
  now: Date,
  windowDays: number
): Promise<Result<DocumentListSummary, DocumentMetricCompileError>> {
  return await withDb.tx(async () => {
    const compiled = await compileDocumentMetricList(
      { ...query, viewerUserId: userId },
      now
    );
    if (!compiled.ok) {
      return compiled;
    }
    const scope: SummaryScope = {
      fromSql: compiled.value.fromSql,
      whereSql: compiled.value.whereSql,
      organizationId: query.organizationId,
      now,
      windowDays: resolveWindowDays(windowDays),
    };
    const counts = await readSummaryCounts(scope);
    return ResultHelpers.ok({
      ...(query.artifactIds
        ? { appliedArtifactIds: [...new Set(query.artifactIds)] }
        : {}),
      ...(query.types
        ? {
            appliedTypes: [...new Set(query.types.map(normalizeDocumentType))],
          }
        : {}),
      trendlines: await readSummaryTrendlines(scope),
      ...counts,
      windowDays: scope.windowDays,
    });
  }, SUMMARY_SNAPSHOT_TX_OPTIONS);
}

type SummaryScope = {
  fromSql: Prisma.Sql;
  whereSql: Prisma.Sql;
  organizationId: string;
  now: Date;
  windowDays: number;
};

type SummaryCounts = Pick<
  DocumentListSummary,
  "total" | "producedByAgentSessions" | "updatedInWindow" | "neverEdited"
>;

const MILLISECONDS_PER_DAY = 86_400_000;

async function readSummaryCounts(scope: SummaryScope): Promise<SummaryCounts> {
  const [row] = await withDb((db) =>
    db.$queryRaw<SummaryCounts[]>(Prisma.sql`
      SELECT
        count(*)::int AS "total",
        count(*) FILTER (
          WHERE EXISTS (SELECT 1 ${sessionCreationEvidenceSql(scope.organizationId)})
        )::int AS "producedByAgentSessions",
        count(*) FILTER (
          WHERE a.updated_at >= ${freshnessCutoff(scope).toISOString()}::timestamp(3)
        )::int AS "updatedInWindow",
        count(*) FILTER (WHERE EXISTS (${NEVER_EDITED_SQL}))::int AS "neverEdited"
      FROM ${scope.fromSql}
      WHERE ${scope.whereSql}
    `)
  );
  return {
    total: Number(row?.total ?? 0),
    producedByAgentSessions: Number(row?.producedByAgentSessions ?? 0),
    updatedInWindow: Number(row?.updatedInWindow ?? 0),
    neverEdited: Number(row?.neverEdited ?? 0),
  };
}

function sessionCreationEvidenceSql(organizationId: string): Prisma.Sql {
  return Prisma.sql`
    FROM agent_session_operation_evidence ev
    WHERE ev.organization_id = ${organizationId}::uuid
      AND ev.target_artifact_id = a.id
      AND ev.relationship_kind = ${AttributionRelationshipKind.Creation}`;
}

const NEVER_EDITED_SQL = Prisma.sql`SELECT 1 FROM document_detail d WHERE d.artifact_id = a.id AND d.latest_version <= 1`;

function freshnessCutoff(scope: SummaryScope): Date {
  const days =
    resolveDocumentListRecencyDays({ recencyDays: scope.windowDays }) ??
    scope.windowDays;
  return new Date(scope.now.getTime() - days * MILLISECONDS_PER_DAY);
}

function resolveWindowDays(windowDays: number): number {
  if (!Number.isFinite(windowDays)) {
    return DOCUMENT_SUMMARY_WINDOW_DAYS;
  }
  return Math.max(1, Math.floor(windowDays));
}

export const DOCUMENT_SUMMARY_SNAPSHOT_TX_TIMEOUT_MS = 30_000;

const TrendSeries = {
  Total: "total",
  ProducedByAgentSessions: "producedByAgentSessions",
  UpdatedInWindow: "updatedInWindow",
} as const;
type TrendSeries = (typeof TrendSeries)[keyof typeof TrendSeries];

async function readSummaryTrendlines(
  scope: SummaryScope
): Promise<DocumentSummaryTrendlines> {
  const start = documentMetricTrendStart(scope.now);
  const startSql = Prisma.sql`${start.toISOString()}::timestamp(3)`;
  const nowSql = Prisma.sql`${scope.now.toISOString()}::timestamp(3)`;
  const produced = sessionCreationEvidenceSql(scope.organizationId);
  const rows = await withDb((db) =>
    db.$queryRaw<{ series: TrendSeries; bin: number; count: number }[]>(
      Prisma.sql`
        SELECT e.series,
               floor(extract(epoch FROM (e.at - ${startSql})) / 86400)::int AS bin,
               count(*)::int AS count
        FROM (
          SELECT a.created_at, a.updated_at,
                 CASE WHEN EXISTS (SELECT 1 ${produced}) THEN a.created_at END
                   AS produced_at
          FROM ${scope.fromSql}
          WHERE ${scope.whereSql}
            AND (a.created_at >= ${startSql} OR a.updated_at >= ${startSql})
        ) r
        CROSS JOIN LATERAL (VALUES
          (${TrendSeries.Total}::text, r.created_at),
          (${TrendSeries.UpdatedInWindow}::text, r.updated_at),
          (${TrendSeries.ProducedByAgentSessions}::text, r.produced_at)
        ) AS e(series, at)
        WHERE e.at >= ${startSql} AND e.at <= ${nowSql}
        GROUP BY 1, 2
      `
    )
  );
  return toTrendlines(rows, start, scope.now);
}

function toTrendlines(
  rows: readonly { series: TrendSeries; bin: number; count: number }[],
  start: Date,
  now: Date
): DocumentSummaryTrendlines {
  const trendlines: DocumentSummaryTrendlines = {
    startDate: start.toISOString(),
    endDate: now.toISOString(),
    total: new Array(DOCUMENT_METRIC_TREND_DAYS).fill(0),
    producedByAgentSessions: new Array(DOCUMENT_METRIC_TREND_DAYS).fill(0),
    updatedInWindow: new Array(DOCUMENT_METRIC_TREND_DAYS).fill(0),
  };
  for (const row of rows) {
    const bins = trendlines[row.series];
    if (row.bin >= 0 && row.bin < bins.length) {
      bins[row.bin] = Number(row.count);
    }
  }
  return trendlines;
}

export const SUMMARY_SNAPSHOT_TX_OPTIONS = {
  isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
  timeout: DOCUMENT_SUMMARY_SNAPSHOT_TX_TIMEOUT_MS,
};
