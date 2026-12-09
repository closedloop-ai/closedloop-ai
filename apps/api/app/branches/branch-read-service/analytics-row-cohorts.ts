import { BranchListPageMode } from "@repo/api/src/types/branch-list-contract";
import type { Prisma } from "@repo/database";
import {
  setAppSpanAttributes,
  withAppSpan,
} from "@repo/observability/tracing/spans";
import {
  type BranchAnalyticsCohortWindow,
  branchAnalyticsCohortSpan,
  branchAnalyticsCohortWindow,
  isInBranchAnalyticsCohortWindow,
} from "../branch-analytics-cohort-window";
import { canUseCandidateOrderForServerAnalytics } from "../branch-analytics-query-scope";
import type { BranchAnalyticsArtifactRow } from "../branch-analytics-select";
import { BranchCandidateActivity } from "../branch-candidate-activity-sql";
import {
  type BranchCandidateSnapshot,
  branchCandidateIdsSql,
  getBranchCandidateSnapshots,
  hasBranchCandidate,
} from "../branch-candidate-read";
import type { BranchListOperationQuery } from "../branch-list-query";
import {
  branchAnalyticsCandidatesSql,
  readBranchAnalyticsCandidates,
} from "../branch-list-sql/branch-analytics-candidates-read";
import { getBranchServerAnalyticsRows } from "../branch-server-analytics-cohort";
import { getBranchAnalyticsRows } from "./persisted-row-read";

type BranchAnalyticsRowCohortClient = Parameters<
  typeof getBranchCandidateSnapshots
>[0] &
  Parameters<typeof getBranchAnalyticsRows>[0] &
  Parameters<typeof getBranchServerAnalyticsRows>[0];

type BranchAnalyticsRowCohorts = {
  rows: BranchAnalyticsArtifactRow[];
  canonicalRows: BranchAnalyticsArtifactRow[];
  populationObserved?: boolean;
};

export function loadBranchAnalyticsRowCohorts(
  db: BranchAnalyticsRowCohortClient,
  organizationId: string,
  query: BranchListOperationQuery,
  nowIso: string,
  onCanonicalCandidates?: OnCanonicalCandidates
): Promise<BranchAnalyticsRowCohorts> {
  const operationQuery = query.evaluationNow
    ? query
    : { ...query, evaluationNow: new Date(nowIso) };
  const cohortWindow = branchAnalyticsCohortWindow(
    operationQuery,
    new Date(nowIso)
  );
  if (cohortWindow) {
    return loadWindowedBranchAnalyticsRowCohorts(
      db,
      organizationId,
      operationQuery,
      cohortWindow,
      onCanonicalCandidates
    );
  }
  if (operationQuery.pageMode === BranchListPageMode.Server) {
    return loadServerBranchAnalyticsRowCohorts(
      db,
      organizationId,
      operationQuery,
      nowIso,
      onCanonicalCandidates
    );
  }
  return loadPersistedBranchAnalyticsRowCohorts(
    db,
    organizationId,
    operationQuery,
    onCanonicalCandidates
  );
}

async function loadPersistedBranchAnalyticsRowCohorts(
  db: BranchAnalyticsRowCohortClient,
  organizationId: string,
  query: BranchListOperationQuery,
  onCanonicalCandidates: OnCanonicalCandidates | undefined
): Promise<BranchAnalyticsRowCohorts> {
  const candidates = await loadBranchAnalyticsCohortCandidates(
    db,
    organizationId,
    query,
    "branches.analytics.initial",
    onCanonicalCandidates
  );
  const rows = await hydrateBranchAnalyticsRows(
    db,
    organizationId,
    candidates,
    "branches.analytics.initial"
  );
  return {
    rows,
    canonicalRows: rows,
  };
}

async function loadWindowedBranchAnalyticsRowCohorts(
  db: BranchAnalyticsRowCohortClient,
  organizationId: string,
  query: BranchListOperationQuery,
  cohortWindow: BranchAnalyticsCohortWindow,
  onCanonicalCandidates: OnCanonicalCandidates | undefined
): Promise<BranchAnalyticsRowCohorts> {
  const evaluationNow = query.evaluationNow ?? new Date();
  const candidates = await loadBranchAnalyticsCohortCandidates(
    db,
    organizationId,
    { ...query, ...branchAnalyticsCohortSpan(cohortWindow) },
    "branches.analytics.canonical",
    onCanonicalCandidates,
    (candidate) =>
      isInBranchAnalyticsCohortWindow(
        candidate.lastActivityAt,
        cohortWindow,
        evaluationNow
      )
  );
  const windowedCandidates = candidates.filter((candidate) =>
    isInBranchAnalyticsCohortWindow(
      candidate.lastActivityAt,
      { startDate: query.startDate, endDate: query.endDate, prior: null },
      evaluationNow
    )
  );
  const canonicalRows = await hydrateBranchAnalyticsRows(
    db,
    organizationId,
    candidates,
    "branches.analytics.canonical"
  );
  return {
    rows: filterRowsByCandidateIds(canonicalRows, windowedCandidates),
    canonicalRows,
    ...(candidates.length === 0
      ? {
          populationObserved: await hasNonDatePopulation(
            db,
            organizationId,
            query
          ),
        }
      : {}),
  };
}

function hasNonDatePopulation(
  db: BranchAnalyticsRowCohortClient,
  organizationId: string,
  query: BranchListOperationQuery
): Promise<boolean> {
  const nonDateQuery = { ...query, startDate: undefined, endDate: undefined };
  return query.pageMode === BranchListPageMode.Server &&
    !canUseCandidateOrderForServerAnalytics(query)
    ? readBranchAnalyticsCandidates(db, organizationId, nonDateQuery, 1).then(
        (candidates) => candidates.length > 0
      )
    : hasBranchCandidate(db, organizationId, nonDateQuery);
}

async function loadServerBranchAnalyticsRowCohorts(
  db: BranchAnalyticsRowCohortClient,
  organizationId: string,
  query: BranchListOperationQuery,
  nowIso: string,
  onCanonicalCandidates: OnCanonicalCandidates | undefined
): Promise<BranchAnalyticsRowCohorts> {
  const candidates = await loadBranchAnalyticsCohortCandidates(
    db,
    organizationId,
    query,
    "branches.analytics.server.initial",
    onCanonicalCandidates
  );
  const rows = await getBranchServerAnalyticsRows(
    db,
    organizationId,
    query,
    nowIso,
    { candidates }
  );
  return {
    rows,
    canonicalRows: rows,
  };
}

function loadBranchAnalyticsCohortCandidates(
  db: BranchAnalyticsRowCohortClient,
  organizationId: string,
  query: BranchListOperationQuery,
  spanPrefix: string,
  onCanonicalCandidates: OnCanonicalCandidates | undefined,
  inCohort: (candidate: BranchCandidateSnapshot) => boolean = () => true
): Promise<BranchCandidateSnapshot[]> {
  return withAppSpan(`${spanPrefix}.candidate_snapshots`, async () => {
    const read =
      query.pageMode === BranchListPageMode.Server &&
      !canUseCandidateOrderForServerAnalytics(query)
        ? await readBranchAnalyticsCandidates(db, organizationId, query)
        : await getBranchCandidateSnapshots(
            db,
            organizationId,
            query,
            BranchCandidateActivity.Stored
          );
    const result = read.filter(inCohort);
    setAppSpanAttributes({
      [`${spanPrefix}.candidate_branch_count`]: result.length,
    });
    onCanonicalCandidates?.(result.map((candidate) => candidate.id));
    return result;
  });
}

function hydrateBranchAnalyticsRows(
  db: BranchAnalyticsRowCohortClient,
  organizationId: string,
  candidates: readonly BranchCandidateSnapshot[],
  spanPrefix: string
): Promise<BranchAnalyticsArtifactRow[]> {
  return withAppSpan(`${spanPrefix}.analytics_row_hydration`, async () => {
    const result = await getBranchAnalyticsRows(
      db,
      organizationId,
      candidates.map((candidate) => candidate.id),
      candidates
    );
    setAppSpanAttributes({
      [`${spanPrefix}.analytics_row_count`]: result.length,
    });
    return result;
  });
}

function filterRowsByCandidateIds(
  rows: readonly BranchAnalyticsArtifactRow[],
  candidates: readonly BranchCandidateSnapshot[]
): BranchAnalyticsArtifactRow[] {
  const candidateIds = new Set(candidates.map((candidate) => candidate.id));
  return rows.filter((row) => candidateIds.has(row.id));
}

export function nonDateCandidatePopulationSql(
  organizationId: string,
  query: BranchListOperationQuery,
  evaluationNow: Date
): Prisma.Sql {
  const nonDateQuery = {
    ...query,
    startDate: undefined,
    endDate: undefined,
    evaluationNow,
  };
  return query.pageMode === BranchListPageMode.Server &&
    !canUseCandidateOrderForServerAnalytics(query)
    ? branchAnalyticsCandidatesSql(organizationId, nonDateQuery)
    : branchCandidateIdsSql(organizationId, nonDateQuery, evaluationNow);
}

/**
 * ISS-13945: called with the ids of the candidates the canonical rows hydrate
 * from, before hydration runs, so reads keyed on the cohort can start on them.
 */
type OnCanonicalCandidates = (candidateIds: readonly string[]) => void;
