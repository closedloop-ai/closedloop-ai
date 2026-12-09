import {
  setAppSpanAttributes,
  withAppSpan,
} from "@repo/observability/tracing/spans";
import { canUseCandidateOrderForServerAnalytics } from "./branch-analytics-query-scope";
import { BranchCandidateActivity } from "./branch-candidate-activity-sql";
import {
  type BranchCandidateSnapshot,
  getBranchCandidateSnapshots,
} from "./branch-candidate-read";
import type { BranchListOperationQuery } from "./branch-list-query";
import { readBranchAnalyticsCandidates } from "./branch-list-sql/branch-analytics-candidates-read";
import { getBranchAnalyticsRows } from "./branch-read-service/persisted-row-read";

type ServerAnalyticsClient = Parameters<typeof getBranchCandidateSnapshots>[0] &
  Parameters<typeof getBranchAnalyticsRows>[0];

type ServerAnalyticsOptions = {
  spanPrefix?: string;
  candidates?: BranchCandidateSnapshot[];
};

export async function getBranchServerAnalyticsRows(
  db: ServerAnalyticsClient,
  organizationId: string,
  query: BranchListOperationQuery,
  nowIso: string,
  options: ServerAnalyticsOptions = {}
) {
  const spanPrefix = options.spanPrefix ?? "branches.analytics.server.initial";
  const operationQuery = query.evaluationNow
    ? query
    : { ...query, evaluationNow: new Date(nowIso) };
  const candidates =
    options.candidates ??
    (await withAppSpan(
      `${spanPrefix}.candidate_snapshots`,
      async () => {
        const result = canUseCandidateOrderForServerAnalytics(query)
          ? await getBranchCandidateSnapshots(
              db,
              organizationId,
              operationQuery,
              BranchCandidateActivity.Stored
            )
          : await readBranchAnalyticsCandidates(
              db,
              organizationId,
              operationQuery
            );
        setAppSpanAttributes({
          [`${spanPrefix}.candidate_branch_count`]: result.length,
        });
        return result;
      },
      branchAnalyticsQuerySpanAttributes(query)
    ));
  const selectedIds = candidates.map((candidate) => candidate.id);
  const candidatesById = new Map(
    candidates.map((candidate) => [candidate.id, candidate])
  );
  return withAppSpan(`${spanPrefix}.analytics_row_hydration`, async () =>
    instrumentAnalyticsRowCount(
      await getBranchAnalyticsRows(
        db,
        organizationId,
        selectedIds,
        selectedIds.flatMap((id) => {
          const candidate = candidatesById.get(id);
          return candidate ? [candidate] : [];
        })
      ),
      spanPrefix
    )
  );
}

function instrumentAnalyticsRowCount<Row>(
  rows: Row[],
  spanPrefix: string
): Row[] {
  setAppSpanAttributes({
    [`${spanPrefix}.analytics_row_count`]: rows.length,
  });
  return rows;
}

export function branchAnalyticsQuerySpanAttributes(
  query: BranchListOperationQuery
) {
  return {
    "branches.analytics.page_mode_server": true,
    "branches.analytics.date_bounded": Boolean(
      query.startDate || query.endDate
    ),
    "branches.analytics.has_status_filter": Boolean(query.status),
    "branches.analytics.has_search_filter": Boolean(query.search),
    "branches.analytics.has_repository_filter": Boolean(query.repository),
  };
}
