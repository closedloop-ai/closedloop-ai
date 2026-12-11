import type { SyncedSessionActivityMetrics } from "@repo/api/src/types/session-activity-metrics";
import {
  MAX_ROLLUP_COUNT,
  MAX_TIER_SPEND_USD,
} from "@repo/api/src/types/session-activity-metrics-normalize";
import { ArtifactRefTargetKind } from "@repo/api/src/types/session-artifact-link";
import type { SyncedSessionLoadOptions } from "../agent-sync/agent-session-sync-source.js";
import { branchPushEvidenceSql } from "./branch-push-evidence-sql.js";
import type {
  SqliteArtifactLinkRow,
  SqlitePullRequestLifecycleRow,
  SqlitePullRequestRow,
  SqliteSessionAnalyticsRow,
} from "./db-row-types.js";
import { CANONICAL_PR_OPENED_AT_SQL } from "./pr-opened-at-rank-sql.js";
import { priorityColumnSql } from "./priority-upload-marker.js";
import type { DesktopPrismaReader } from "./prisma-client.js";
import { selectRowsByIds } from "./session-detail-mappers.js";

export type SqliteSessionActivityMetricsRow = {
  session_id: string;
  autonomy_band: string | null;
  coverage: number | null;
  spend_low_conf_usd: number | null;
  spend_medium_conf_usd: number | null;
  spend_high_conf_usd: number | null;
  segment_count: number | null;
  covered_segment_count: number | null;
  version: number | null;
  metric_version: number | null;
};

export function readActivityMetrics(
  reader: DesktopPrismaReader,
  ids: string[]
): Promise<SqliteSessionActivityMetricsRow[]> {
  return selectRowsByIds<SqliteSessionActivityMetricsRow>(
    reader,
    `
      SELECT
        session_id,
        autonomy_band,
        coverage,
        spend_low_conf_usd,
        spend_medium_conf_usd,
        spend_high_conf_usd,
        segment_count,
        covered_segment_count,
        version,
        metric_version
      FROM session_activity_metrics
      WHERE session_id IN (__IDS__)
    `,
    ids
  );
}

export function indexActivityMetrics(
  rows: readonly SqliteSessionActivityMetricsRow[] | undefined
): ReadonlyMap<string, SqliteSessionActivityMetricsRow> {
  return new Map((rows ?? []).map((row) => [row.session_id, row]));
}

export function syncedActivityMetricsField(
  rowsById: ReadonlyMap<string, SqliteSessionActivityMetricsRow>,
  sessionId: string
): { activityMetrics: SyncedSessionActivityMetrics | null } {
  return {
    activityMetrics: mapSyncedSessionActivityMetrics(rowsById.get(sessionId)),
  };
}

export function mapSyncedSessionActivityMetrics(
  row: SqliteSessionActivityMetricsRow | undefined
): SyncedSessionActivityMetrics | null {
  if (!row) {
    return null;
  }
  const low = finiteAmount(row.spend_low_conf_usd);
  const medium = finiteAmount(row.spend_medium_conf_usd);
  const high = finiteAmount(row.spend_high_conf_usd);
  const splitIsWhole = low !== null && medium !== null && high !== null;
  const metrics: SyncedSessionActivityMetrics = {
    ...(row.autonomy_band ? { autonomyBand: row.autonomy_band } : {}),
    ...(ratio(row.coverage) === null ? {} : { coverage: ratio(row.coverage) }),
    ...(splitIsWhole
      ? {
          spendLowConfUsd: low,
          spendMediumConfUsd: medium,
          spendHighConfUsd: high,
        }
      : {}),
    ...countField("segmentCount", row.segment_count),
    ...countField("coveredSegmentCount", row.covered_segment_count),
    ...countField("classifierVersion", row.version),
    ...countField("metricVersion", row.metric_version),
  };
  return Object.keys(metrics).length > 0 ? metrics : null;
}

function countField<K extends string>(
  key: K,
  value: number | null
): Partial<Record<K, number>> {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > MAX_ROLLUP_COUNT
  ) {
    return {};
  }
  return { [key]: value } as Partial<Record<K, number>>;
}

function finiteAmount(value: number | null): number | null {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > MAX_TIER_SPEND_USD
  ) {
    return null;
  }
  return value;
}

function ratio(value: number | null): number | null {
  const amount = finiteAmount(value);
  return amount === null || amount > 1 ? null : amount;
}

export function readSessionAnalyticsRows(
  reader: DesktopPrismaReader,
  ids: string[]
): Promise<SqliteSessionAnalyticsRow[]> {
  return selectRowsByIds<SqliteSessionAnalyticsRow>(
    reader,
    `
      SELECT
        session_id,
        started_at,
        started_day,
        status,
        harness,
        is_human,
        human_turns,
        agent_turns,
        event_count,
        tool_invocations,
        error_events,
        input_tokens,
        output_tokens,
        cache_read_tokens,
        cache_write_tokens,
        est_cost,
        runtime_ms,
        updated_at
      FROM session_analytics
      WHERE session_id IN (__IDS__)
    `,
    ids
  );
}

export function readPullRequestRows(
  reader: DesktopPrismaReader,
  ids: string[]
): Promise<SqlitePullRequestRow[]> {
  return selectRowsByIds<SqlitePullRequestRow>(
    reader,
    `
      SELECT session_id, pr_number, repo_full_name, title,
        closed_at, observed_at
      FROM (
        SELECT
          sal.session_id AS session_id,
          a.pr_number AS pr_number,
          a.repo_full_name AS repo_full_name,
          a.title AS title,
          NULL AS closed_at,
          a.last_seen_at AS observed_at,
          ROW_NUMBER() OVER (
            PARTITION BY sal.session_id, a.pr_number, a.repo_full_name
            ORDER BY a.last_seen_at DESC
          ) AS rn
        FROM session_artifact_links sal
        JOIN artifacts a ON a.id = sal.artifact_id
        WHERE sal.session_id IN (__IDS__)
          AND a.kind = 'pull_request'
          AND a.pr_number IS NOT NULL
          AND (sal.relation IN ('created', 'workspace')
               OR sal.method = 'harness_pr_link')
      ) ranked
      WHERE rn = 1
      ORDER BY session_id, pr_number, repo_full_name
    `,
    ids
  );
}

export function readPullRequestLifecycleRows(
  reader: DesktopPrismaReader,
  ids: string[]
): Promise<SqlitePullRequestLifecycleRow[]> {
  return selectRowsByIds<SqlitePullRequestLifecycleRow>(
    reader,
    `
      SELECT
        pr.session_id AS session_id,
        pr.pr_number AS pr_number,
        pr.repo_full_name AS repo_full_name,
        pr.closed_at AS closed_at
      FROM pull_requests pr
      WHERE pr.session_id IN (__IDS__)
        AND pr.pr_number IS NOT NULL
        AND pr.repo_full_name IS NOT NULL
    `,
    ids
  );
}

export function readArtifactLinkRows(
  reader: DesktopPrismaReader,
  ids: string[],
  options?: Pick<SyncedSessionLoadOptions, "priorityProjection"> & {
    omitLinkEvidence?: boolean;
  }
): Promise<SqliteArtifactLinkRow[]> {
  return selectRowsByIds<SqliteArtifactLinkRow>(
    reader,
    `
      SELECT
        sal.id AS link_id,
        sal.session_id,
        a.kind AS target_kind,
        a.slug,
        sal.is_primary,
        sal.method,
        ${options?.omitLinkEvidence ? "NULL" : "sal.evidence"} AS link_evidence,
        a.repo_full_name,
        a.pr_number,
        a.url,
        sal.relation,
        a.sha,
        a.title,
        a.branch_name,
        a.base_ref,
        ${priorityColumnSql("a", options?.priorityProjection)} AS priority,
        sal.observed_at AS link_observed_at,
        sal.created_at AS link_created_at,
        -- ISS-13181: the cloud links a branch only once it reached the remote
        -- (a PR's head needs no push), and never the repository's default
        -- branch. Desktop checks what it can locally: some local session
        -- pushed it, and a local clone's default branch. A default branch is
        -- not probed for pushes.
        ${BRANCH_IS_REPO_DEFAULT_SQL} AS branch_is_repo_default,
        CASE WHEN a.kind = '${ArtifactRefTargetKind.Branch}'
               AND a.repo_full_name IS NOT NULL AND a.branch_name IS NOT NULL
               AND NOT ${BRANCH_IS_REPO_DEFAULT_SQL}
          THEN ${branchPushEvidenceSql("a")}
        END AS branch_published,
        a.committed_at AS artifact_committed_at,
        a.observed_at AS artifact_observed_at,
        a.last_seen_at AS artifact_last_seen_at,
        -- FEA-3329: the AUTHORITATIVE PR-opened instant, earliest-first across
        -- every pull_requests row for this (repo, number) so the join stays 1:1
        -- with the link row. NULL whenever no release ever stored one -- the
        -- enrichment lane that wrote the column was deleted by PLN-1535 (PR
        -- #4435), so nothing in this tree fills it in later. On NULL the marker
        -- builder anchors the PR marker on the corrected session activity END,
        -- NOT on the observed timestamps beside it, which it rejects as rebuild
        -- artifacts (session-artifact-markers.ts). ISS-11106: ranked by
        -- instant, not by bytes -- see pr-opened-at-rank-sql.ts.
        ${CANONICAL_PR_OPENED_AT_SQL} AS pr_opened_at
      FROM session_artifact_links sal
      JOIN artifacts a ON a.id = sal.artifact_id
      WHERE sal.session_id IN (__IDS__)
      -- ISS-13180: sal.id breaks created_at ties so every read returns one
      -- order. The linked branch (resolveArtifactLinkBranch) ranks links by
      -- observed time itself (ISS-13181) and falls back to this order.
      ORDER BY sal.session_id ASC, sal.created_at ASC, sal.id ASC
    
    `,
    ids
  );
}

const BRANCH_IS_REPO_DEFAULT_SQL = `(CASE
    WHEN a.kind IN ('${ArtifactRefTargetKind.Branch}', '${ArtifactRefTargetKind.PullRequest}')
      AND a.repo_full_name IS NOT NULL AND a.branch_name IS NOT NULL
    THEN EXISTS (
      SELECT 1 FROM repos r
      WHERE r.repo_full_name = a.repo_full_name
        AND r.default_branch = a.branch_name
    )
  END)`;
