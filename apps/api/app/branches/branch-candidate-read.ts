import {
  BRANCH_CONTRIBUTOR_USER_ID_PARAM,
  BRANCH_LOC_MAX_PARAM,
  BRANCH_LOC_MIN_PARAM,
  normalizeRepoFullName,
} from "@repo/api/src/types/branch";
import { ArtifactType, Prisma } from "@repo/database";
import { toSqlContainsPattern } from "@/lib/sql-like";
import type { CanonicalCloudBranchActivityAtom } from "./branch-activity-canonical-read";
import {
  BranchCandidateActivity,
  branchCandidateActivityExpr,
  branchCandidateActivityJoinsSql,
  branchCandidateSortActivityExpr,
} from "./branch-candidate-activity-sql";
import {
  appendBranchCandidateLocRangePredicate,
  branchContributorExistsSql,
} from "./branch-contribution-sql";
import type { BranchListOperationQuery } from "./branch-list-query";
import {
  type BranchFilterStatus,
  branchCandidateStatusClause,
} from "./branch-read-service/status-filter-sql";
import { normalizedRepositoryFullNameSql } from "./branch-repository-name-sql";
import {
  cloudBranchMetricDenominatorEligibilitySetSql,
  cloudBranchProductEligibilitySetSql,
} from "./branch-stored-gate-sql";

const BranchCandidateEligibility = {
  Product: "product",
  MetricDenominator: "metric_denominator",
} as const;
type BranchCandidateEligibility =
  (typeof BranchCandidateEligibility)[keyof typeof BranchCandidateEligibility];

type BranchCandidateClient = {
  $queryRaw: <T>(query: Prisma.Sql) => Promise<T>;
};

export type BranchCandidateSnapshot = {
  id: string;
  repositorySortKey: string;
  branchSortKey: string;

  lastActivityAt: Date | null;

  activityAtom: CanonicalCloudBranchActivityAtom | null;

  linkedSessionActivityAt: Date | null;
};

export function indexBranchCandidateSnapshots(
  candidates: readonly BranchCandidateSnapshot[]
): ReadonlyMap<string, BranchCandidateSnapshot> {
  return new Map(candidates.map((candidate) => [candidate.id, candidate]));
}

export function applyBranchCandidateActivitySnapshot<
  Row extends { id: string; branch: object },
>(
  row: Row,
  candidatesById: ReadonlyMap<string, BranchCandidateSnapshot>
): Row & {
  branch: Row["branch"] & {
    activityAtoms: CanonicalCloudBranchActivityAtom[];
    linkedSessionActivityAt: Date | null;
  };
} {
  const candidate = candidatesById.get(row.id);
  return {
    ...row,
    branch: {
      ...row.branch,
      activityAtoms: candidate?.activityAtom ? [candidate.activityAtom] : [],
      linkedSessionActivityAt: candidate?.linkedSessionActivityAt ?? null,
    },
  };
}

type BranchCandidateRawRow = {
  id: string | null;
  repositorySortKey: string | null;
  branchSortKey: string | null;
  lastActivityAt: Date | null;
  atomVersion?: number | null;
  atomSource?: string | null;
  atomSourceEventId?: string | null;
  atomOccurredAt?: Date | null;
  atomActivityKind?: string | null;
  atomAttributionKind?: string | null;
  atomPullRequestDetailId?: string | null;
  atomCompleteness?: string | null;
  atomCreatedAt?: Date | null;
  linkedSessionActivityAt?: Date | null;
};

type BranchCandidatePageRow = BranchCandidateRawRow & {
  count: bigint | number | string;
  retainedUnavailableCount: bigint | number | string;
};

type BranchCandidateIdRow = {
  id: string | null;
};

type BranchCandidateKeysetCursor = {
  id: string;
  repositorySortKey: string;
  branchSortKey: string;
  activitySortKey: Date | null;
};

export async function getBranchCandidatePage(
  db: BranchCandidateClient,
  organizationId: string,
  query: BranchListOperationQuery,
  limit: number,
  offset: number,
  evaluationNow: Date = new Date()
): Promise<{
  candidates: BranchCandidateSnapshot[];
  ids: string[];
  total: number;
  hasMore: boolean;
  retainedUnavailableCount: number;
  evaluationNow: Date;
}> {
  const activity = BranchCandidateActivity.Stored;
  const whereClause = branchCandidateWhereClause(
    organizationId,
    query,
    undefined,
    BranchCandidateEligibility.Product,
    evaluationNow,
    activity
  );
  const rows = await db.$queryRaw<BranchCandidatePageRow[]>(Prisma.sql`
    WITH candidates AS (
      SELECT ${branchCandidateSnapshotFieldsSql(activity)}
      ${branchCandidateFromClause(activity)}
      ${whereClause}
    ), page_candidates AS (
      SELECT *
      FROM candidates candidate
      ${branchCandidateOrderClause(Prisma.sql`candidate`, evaluationNow)}
      LIMIT ${limit}
      OFFSET ${offset}
    )
    SELECT page_candidate.*, candidate_count.count,
      candidate_count.retained_unavailable_count AS "retainedUnavailableCount"
    FROM (
      SELECT
        COUNT(*)::bigint AS count,
        COUNT(*) FILTER (
          WHERE "lastActivityAt" IS NULL
            OR "lastActivityAt" > ${evaluationNow}
        )::bigint AS retained_unavailable_count
      FROM candidates
    ) candidate_count
    LEFT JOIN page_candidates page_candidate ON TRUE
    ${branchCandidateOrderClause(Prisma.sql`page_candidate`, evaluationNow)}
  `);
  const candidates = rows.flatMap(candidateSnapshotFromRawRow);
  const ids = candidates.map((candidate) => candidate.id);
  const total = Number(rows[0]?.count ?? 0);
  return {
    candidates,
    ids,
    total,
    hasMore: offset + ids.length < total,
    retainedUnavailableCount: Number(rows[0]?.retainedUnavailableCount ?? 0),
    evaluationNow,
  };
}

export async function getBranchCandidateIds(
  db: BranchCandidateClient,
  organizationId: string,
  query: BranchListOperationQuery
): Promise<string[]> {
  const candidates = await getBranchCandidateSnapshots(
    db,
    organizationId,
    query,
    BranchCandidateActivity.Stored
  );
  return candidates.map((candidate) => candidate.id);
}

export function getGlobalBranchMetricDivisorCandidates(
  db: BranchCandidateClient,
  organizationId: string,
  query: BranchListOperationQuery
): Promise<string[]> {
  const nonDateQuery = {
    ...query,
    startDate: undefined,
    endDate: undefined,
  };
  return readBranchMetricDenominatorCandidateIds(
    db,
    organizationId,
    nonDateQuery,
    nonDateQuery.evaluationNow ?? new Date()
  );
}

export async function getBranchCandidateSnapshots(
  db: BranchCandidateClient,
  organizationId: string,
  query: BranchListOperationQuery,
  activity: BranchCandidateActivity,
  requestedIds?: readonly string[]
): Promise<BranchCandidateSnapshot[]> {
  const read: BranchCandidateSnapshotRead = {
    eligibility: BranchCandidateEligibility.Product,
    activity,
    evaluationNow: query.evaluationNow ?? new Date(),
  };
  if (requestedIds === undefined) {
    return getAllBranchCandidateSnapshots(db, organizationId, query, read);
  }
  const candidates: BranchCandidateSnapshot[] = [];
  for (const branchIds of chunkValues(
    requestedIds,
    BRANCH_CANDIDATE_READ_BATCH_SIZE
  )) {
    candidates.push(
      ...(await readBranchCandidateSnapshots(db, organizationId, query, {
        ...read,
        requestedIds: branchIds,
      }))
    );
  }
  return candidates.sort((left, right) =>
    compareBranchCandidateSnapshots(left, right, read.evaluationNow)
  );
}

export async function hasBranchCandidate(
  db: BranchCandidateClient,
  organizationId: string,
  query: BranchListOperationQuery
): Promise<boolean> {
  const candidates = await readBranchCandidateSnapshots(
    db,
    organizationId,
    query,
    {
      eligibility: BranchCandidateEligibility.Product,
      activity: BranchCandidateActivity.Stored,
      evaluationNow: query.evaluationNow ?? new Date(),
      limit: 1,
    }
  );
  return candidates.length > 0;
}

type BranchCandidateSnapshotRead = {
  eligibility: BranchCandidateEligibility;
  activity: BranchCandidateActivity;
  evaluationNow: Date;
  requestedIds?: readonly string[];
  limit?: number;
  after?: BranchCandidateKeysetCursor;
};

async function getAllBranchCandidateSnapshots(
  db: BranchCandidateClient,
  organizationId: string,
  query: BranchListOperationQuery,
  read: BranchCandidateSnapshotRead
): Promise<BranchCandidateSnapshot[]> {
  const candidates: BranchCandidateSnapshot[] = [];
  let after: BranchCandidateKeysetCursor | undefined;
  while (true) {
    const page = await readBranchCandidateSnapshots(db, organizationId, query, {
      ...read,
      limit: BRANCH_FULL_CORPUS_CANDIDATE_READ_BATCH_SIZE,
      after,
    });
    candidates.push(...page);
    const last = page.at(-1);
    if (page.length < BRANCH_FULL_CORPUS_CANDIDATE_READ_BATCH_SIZE || !last) {
      return candidates;
    }
    after = branchCandidateKeysetCursorFor(last, read.evaluationNow);
  }
}

async function readBranchCandidateSnapshots(
  db: BranchCandidateClient,
  organizationId: string,
  query: BranchListOperationQuery,
  read: BranchCandidateSnapshotRead
): Promise<BranchCandidateSnapshot[]> {
  const { activity, evaluationNow, limit } = read;
  const rows = await db.$queryRaw<BranchCandidateRawRow[]>(Prisma.sql`
    SELECT ${branchCandidateSnapshotFieldsSql(activity)}
    ${branchCandidateFromClause(activity)}
    ${branchCandidateWhereClause(organizationId, query, read.requestedIds, read.eligibility, evaluationNow, activity)}
    ${branchCandidateKeysetClause(read.after, evaluationNow, activity)}
    ${branchCandidateOrderClause(Prisma.sql`a`, evaluationNow, activity)}
    ${limit === undefined ? Prisma.empty : Prisma.sql`LIMIT ${limit}`}
  `);
  return rows.flatMap(candidateSnapshotFromRawRow);
}

export function branchMetricDenominatorIdsSql(
  organizationId: string,
  query: BranchListOperationQuery,
  evaluationNow: Date,
  activityWindow?: Prisma.Sql
): Prisma.Sql {
  return Prisma.sql`${branchIdsSql(
    organizationId,
    query,
    evaluationNow,
    BranchCandidateEligibility.MetricDenominator
  )}${activityWindow ? Prisma.sql` AND ${activityWindow}` : Prisma.empty}`;
}

export function branchCandidateIdsSql(
  organizationId: string,
  query: BranchListOperationQuery,
  evaluationNow: Date
): Prisma.Sql {
  return branchIdsSql(
    organizationId,
    query,
    evaluationNow,
    BranchCandidateEligibility.Product
  );
}

function branchIdsSql(
  organizationId: string,
  query: BranchListOperationQuery,
  evaluationNow: Date,
  eligibility: BranchCandidateEligibility
): Prisma.Sql {
  return Prisma.sql`
    SELECT a.id
    FROM artifacts a
    INNER JOIN branch_detail b ON b.artifact_id = a.id
    ${branchCandidateWhereClause(
      organizationId,
      query,
      undefined,
      eligibility,
      evaluationNow,
      BranchCandidateActivity.Stored
    )}`;
}

async function readBranchMetricDenominatorCandidateIds(
  db: BranchCandidateClient,
  organizationId: string,
  query: BranchListOperationQuery,
  evaluationNow: Date
): Promise<string[]> {
  const rows = await db.$queryRaw<BranchCandidateIdRow[]>(Prisma.sql`
    ${branchMetricDenominatorIdsSql(organizationId, query, evaluationNow)}
  `);
  return rows.flatMap(({ id }) => (id === null ? [] : [id]));
}

function compareBranchCandidateSnapshots(
  left: BranchCandidateSnapshot,
  right: BranchCandidateSnapshot,
  evaluationNow: Date
): number {
  const now = evaluationNow.getTime();
  const leftOccurredAt = left.lastActivityAt?.getTime() ?? null;
  const rightOccurredAt = right.lastActivityAt?.getTime() ?? null;
  const leftActivity =
    leftOccurredAt !== null && leftOccurredAt <= now ? leftOccurredAt : null;
  const rightActivity =
    rightOccurredAt !== null && rightOccurredAt <= now ? rightOccurredAt : null;
  if (leftActivity !== rightActivity) {
    if (leftActivity === null) {
      return 1;
    }
    if (rightActivity === null) {
      return -1;
    }
    return rightActivity - leftActivity;
  }
  return (
    left.repositorySortKey.localeCompare(right.repositorySortKey) ||
    left.branchSortKey.localeCompare(right.branchSortKey) ||
    left.id.localeCompare(right.id)
  );
}

function chunkValues<Value>(
  values: readonly Value[],
  size: number
): readonly Value[][] {
  const chunks: Value[][] = [];
  for (let offset = 0; offset < values.length; offset += size) {
    chunks.push(values.slice(offset, offset + size));
  }
  return chunks;
}

export const BRANCH_CANDIDATE_READ_BATCH_SIZE = 500;
const BRANCH_FULL_CORPUS_CANDIDATE_READ_BATCH_SIZE = 5000;

function branchCandidateKeysetCursorFor(
  candidate: BranchCandidateSnapshot,
  evaluationNow: Date
): BranchCandidateKeysetCursor {
  const occurredAt = candidate.lastActivityAt;
  return {
    id: candidate.id,
    repositorySortKey: candidate.repositorySortKey,
    branchSortKey: candidate.branchSortKey,
    activitySortKey:
      occurredAt && occurredAt <= evaluationNow ? occurredAt : null,
  };
}

function branchCandidateKeysetClause(
  after: BranchCandidateKeysetCursor | undefined,
  evaluationNow: Date,
  activityRead: BranchCandidateActivity
): Prisma.Sql {
  if (!after) {
    return Prisma.empty;
  }
  const activity = branchCandidateSortActivityExpr(evaluationNow, activityRead);
  const repository = normalizedRepositorySortKey();
  const branch = Prisma.sql`btrim(b.branch_name)`;
  const identityTiebreaker = Prisma.sql`
    ${repository} > ${after.repositorySortKey}
    OR (${repository} = ${after.repositorySortKey} AND ${branch} > ${after.branchSortKey})
    OR (${repository} = ${after.repositorySortKey} AND ${branch} = ${after.branchSortKey} AND a.id > ${after.id}::uuid)
  `;
  if (!after.activitySortKey) {
    return Prisma.sql`AND ${activity} IS NULL AND (${identityTiebreaker})`;
  }

  const storedBound =
    activityRead === BranchCandidateActivity.Stored
      ? Prisma.sql`AND (b.last_activity_at IS NULL OR b.last_activity_at > ${evaluationNow} OR b.last_activity_at <= ${after.activitySortKey})`
      : Prisma.empty;
  return Prisma.sql`${storedBound} AND (
    ${activity} IS NULL
    OR ${activity} < ${after.activitySortKey}
    OR (${activity} = ${after.activitySortKey} AND (${identityTiebreaker}))
  )`;
}

export function branchCandidateFromClause(
  activity: BranchCandidateActivity
): Prisma.Sql {
  return Prisma.sql`
    FROM artifacts a
    INNER JOIN branch_detail b ON b.artifact_id = a.id
    ${branchCandidateActivityJoinsSql(activity)}
  `;
}

function branchCandidateSnapshotFieldsSql(
  activity: BranchCandidateActivity
): Prisma.Sql {
  const identity = Prisma.sql`
      a.id,
      ${normalizedRepositorySortKey()} AS "repositorySortKey",
      btrim(b.branch_name) AS "branchSortKey",
      ${branchCandidateActivityExpr(activity)} AS "lastActivityAt"`;
  if (activity === BranchCandidateActivity.Stored) {
    return identity;
  }
  return Prisma.sql`${identity},
      latest_activity_atom.version AS "atomVersion",
      latest_activity_atom.source AS "atomSource",
      latest_activity_atom.source_event_id AS "atomSourceEventId",
      latest_activity_atom.occurred_at AS "atomOccurredAt",
      latest_activity_atom.activity_kind AS "atomActivityKind",
      latest_activity_atom.attribution_kind AS "atomAttributionKind",
      latest_activity_atom.pull_request_detail_id AS "atomPullRequestDetailId",
      latest_activity_atom.completeness AS "atomCompleteness",
      latest_activity_atom.created_at AS "atomCreatedAt",
      linked_session_activity.last_activity_at AS "linkedSessionActivityAt"
  `;
}

function branchCandidateOrderClause(
  rowAlias: Prisma.Sql,
  evaluationNow: Date,
  directActivity?: BranchCandidateActivity
): Prisma.Sql {
  if (directActivity) {
    return Prisma.sql`
      ORDER BY ${branchCandidateSortActivityExpr(evaluationNow, directActivity)} DESC NULLS LAST,
        ${normalizedRepositorySortKey()} ASC,
        btrim(b.branch_name) ASC,
        a.id ASC
    `;
  }
  return Prisma.sql`
    ORDER BY CASE
        WHEN ${rowAlias}."lastActivityAt" > ${evaluationNow} THEN NULL
        ELSE ${rowAlias}."lastActivityAt"
      END DESC NULLS LAST,
      ${rowAlias}."repositorySortKey" ASC,
      ${rowAlias}."branchSortKey" ASC,
      ${rowAlias}.id ASC
  `;
}

export function candidateSnapshotFromRawRow(
  row: BranchCandidateRawRow
): BranchCandidateSnapshot[] {
  if (
    row.id === null ||
    row.repositorySortKey === null ||
    row.branchSortKey === null
  ) {
    return [];
  }
  return [
    {
      id: row.id,
      repositorySortKey: row.repositorySortKey,
      branchSortKey: row.branchSortKey,
      lastActivityAt: row.lastActivityAt,
      activityAtom: candidateActivityAtomFromRawRow(row),
      linkedSessionActivityAt: row.linkedSessionActivityAt ?? null,
    },
  ];
}

export function normalizedRepositorySortKey(): Prisma.Sql {
  return normalizedRepositoryFullNameSql(Prisma.sql`b.repository_full_name`);
}

function candidateActivityAtomFromRawRow(
  row: BranchCandidateRawRow
): CanonicalCloudBranchActivityAtom | null {
  if (
    row.atomVersion == null ||
    row.atomSource == null ||
    row.atomSourceEventId == null ||
    row.atomOccurredAt == null ||
    row.atomAttributionKind == null ||
    row.atomCompleteness == null ||
    row.atomCreatedAt == null
  ) {
    return null;
  }
  return {
    version: row.atomVersion,
    source: row.atomSource,
    sourceEventId: row.atomSourceEventId,
    occurredAt: row.atomOccurredAt,
    activityKind: row.atomActivityKind ?? null,
    attributionKind: row.atomAttributionKind,
    pullRequestDetailId: row.atomPullRequestDetailId ?? null,
    completeness: row.atomCompleteness,
    createdAt: row.atomCreatedAt,
  };
}

function branchCandidateWhereClause(
  organizationId: string,
  query: BranchListOperationQuery,
  requestedIds: readonly string[] | undefined,
  eligibility: BranchCandidateEligibility,
  evaluationNow: Date,
  activity: BranchCandidateActivity
): Prisma.Sql {
  const predicates = [
    ...branchCandidateStaticPredicates(
      organizationId,
      query,
      requestedIds,
      eligibility
    ),
    ...branchCandidateActivityPredicates(query, evaluationNow, activity),
  ];
  return Prisma.sql`WHERE ${Prisma.join(predicates, " AND ")}`;
}

function appendContributorPredicate(
  predicates: Prisma.Sql[],
  contributorUserId: string | undefined
) {
  if (contributorUserId) {
    predicates.push(branchContributorExistsSql(contributorUserId));
  }
}

function appendProjectPredicates(
  predicates: Prisma.Sql[],
  projectIds: string[]
) {
  if (projectIds.length > 0) {
    predicates.push(
      Prisma.sql`a.project_id IN (${Prisma.join(
        projectIds.map((projectId) => Prisma.sql`${projectId}::uuid`)
      )})`
    );
  }
}

function appendRepositoryPredicates(
  predicates: Prisma.Sql[],
  repositories: string[]
) {
  if (repositories.length > 0) {
    predicates.push(
      Prisma.sql`b.repository_full_name IN (${Prisma.join(
        repositories.map(normalizeRepoFullName)
      )})`
    );
  }
}

function branchCandidateActivityPredicates(
  query: BranchListOperationQuery,
  evaluationNow: Date,
  activity: BranchCandidateActivity
): Prisma.Sql[] {
  const instant = branchCandidateActivityExpr(activity);
  const predicates: Prisma.Sql[] = [];
  if (query.startDate) {
    predicates.push(
      Prisma.sql`(${instant} IS NULL OR ${instant} > ${evaluationNow} OR ${instant} >= ${query.startDate})`
    );
  }
  if (query.endDate) {
    predicates.push(
      Prisma.sql`(${instant} IS NULL OR ${instant} > ${evaluationNow} OR ${instant} <= ${query.endDate})`
    );
  }
  return predicates;
}

function appendSearchPredicate(
  predicates: Prisma.Sql[],
  rawSearch: string | undefined
) {
  const search = rawSearch?.trim();
  if (!search) {
    return;
  }
  predicates.push(branchCandidateSearchTermSql(search));
}

function appendStatusPredicate(
  predicates: Prisma.Sql[],
  statuses: BranchFilterStatus[]
) {
  if (statuses.length > 0) {
    predicates.push(
      Prisma.sql`(${Prisma.join(
        statuses.map((status) => branchCandidateStatusClause(status)),
        " OR "
      )})`
    );
  }
}

export function branchCandidateStaticWhereClause(
  organizationId: string,
  query: BranchListOperationQuery
): Prisma.Sql {
  return Prisma.sql`WHERE ${Prisma.join(
    branchCandidateStaticPredicates(
      organizationId,
      query,
      undefined,
      BranchCandidateEligibility.Product
    ),
    " AND "
  )}`;
}

export function branchCandidateActivityPredicateSql(
  query: BranchListOperationQuery,
  evaluationNow: Date,
  activity: BranchCandidateActivity
): Prisma.Sql {
  const predicates = branchCandidateActivityPredicates(
    query,
    evaluationNow,
    activity
  );
  return predicates.length > 0
    ? Prisma.join(predicates, " AND ")
    : Prisma.sql`TRUE`;
}

function branchCandidateStaticPredicates(
  organizationId: string,
  query: BranchListOperationQuery,
  requestedIds: readonly string[] | undefined,
  eligibility: BranchCandidateEligibility
): Prisma.Sql[] {
  const predicates: Prisma.Sql[] = [
    Prisma.sql`a.organization_id = ${organizationId}::uuid`,
    Prisma.sql`a.type = ${ArtifactType.BRANCH}::"ArtifactType"`,
    eligibility === BranchCandidateEligibility.Product
      ? cloudBranchProductEligibilitySetSql()
      : cloudBranchMetricDenominatorEligibilitySetSql(),
  ];
  if (requestedIds && requestedIds.length > 0) {
    predicates.push(
      Prisma.sql`a.id IN (${Prisma.join(
        requestedIds.map((branchId) => Prisma.sql`${branchId}::uuid`)
      )})`
    );
  }
  predicates.push(...branchCandidateQueryFilterPredicates(query));
  return predicates;
}

function branchCandidateQueryFilterPredicates(
  query: BranchListOperationQuery
): Prisma.Sql[] {
  const repositories = [...(query.repository ?? []), ...(query.repo ?? [])];
  const predicates: Prisma.Sql[] = [];
  appendProjectPredicates(predicates, query.projectId ?? []);
  appendRepositoryPredicates(predicates, repositories);
  appendSearchPredicate(predicates, query.search);
  appendStatusPredicate(predicates, query.status ?? []);
  appendContributorPredicate(
    predicates,
    query[BRANCH_CONTRIBUTOR_USER_ID_PARAM]
  );
  appendBranchCandidateLocRangePredicate(
    predicates,
    query[BRANCH_LOC_MIN_PARAM],
    query[BRANCH_LOC_MAX_PARAM]
  );
  return predicates;
}

export function branchCandidateSearchTermSql(term: string): Prisma.Sql {
  const pattern = toSqlContainsPattern(term);
  return Prisma.sql`(
    a.name ILIKE ${pattern} ESCAPE '\\'
    OR b.branch_name ILIKE ${pattern} ESCAPE '\\'
    OR b.repository_full_name ILIKE ${pattern} ESCAPE '\\'
    OR EXISTS (
      SELECT 1
      FROM pull_request_detail search_pull_request
      WHERE search_pull_request.id = b.list_pull_request_detail_id
        AND search_pull_request.title ILIKE ${pattern} ESCAPE '\\'
    )
  )`;
}
