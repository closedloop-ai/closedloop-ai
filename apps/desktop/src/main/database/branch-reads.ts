import type { BranchLifecycleBoundaryKind } from "@repo/api/src/types/branch";
import type { Priority } from "@repo/api/src/types/common";
import type { ArtifactRefTargetKind } from "@repo/api/src/types/session-artifact-link";
import {
  mapBranchLifecycleEventRows as mapBranchLifecycleEventRowsImpl,
  readBranchLifecycleEventRowsForBranch as readBranchLifecycleEventRowsForBranchImpl,
  readBranchSessionTokenRowsForBranch as readBranchSessionTokenRowsForBranchImpl,
} from "./branch-lifecycle-reads.js";
import {
  BRANCH_PUSH_METHOD_SQL,
  branchPushEvidenceSql,
} from "./branch-push-evidence-sql.js";
import {
  type BranchTokenAggregateRow,
  queryBranchTokenAggregateRows,
  queryBranchTokenAggregateRowsForBranch,
} from "./branch-token-aggregate-reads.js";
import type { BranchUsageEventWindowBounds } from "./branch-usage-event-window-sql.js";
import {
  readBranchAnalyticsTokenRows as readBranchAnalyticsTokenRowsImpl,
  readBranchUsageEventRows as readBranchUsageEventRowsImpl,
  readBranchUsageTokenRows as readBranchUsageTokenRowsImpl,
} from "./branch-usage-reads.js";
import type { BranchUsageTokenRow } from "./branch-usage-token-row.js";
import {
  BRANCH_PUSH_METHOD_VALUES,
  BRANCH_WRITE_METHOD_VALUES,
  jsonIdListInSql,
  sqlStringList,
} from "./db-constants.js";
import type { DbHostPrisma } from "./prisma-client.js";
import {
  allOrNothingCanonicalSortSql,
  canonicalRankingKeySql,
} from "./session-timestamp-form.js";

const BRANCH_WRITE_METHOD_SQL = sqlStringList(BRANCH_WRITE_METHOD_VALUES);

const LATEST_PUSH_PER_ARTIFACT_SQL = `(
        SELECT
          ranked.artifact_id AS artifact_id,
          ranked.observed_at AS latest_push_observed_at,
          MAX(push_canonical_sort)
        FROM (
          SELECT
            sal_push.artifact_id AS artifact_id,
            sal_push.observed_at AS observed_at,
            ${allOrNothingCanonicalSortSql(
              canonicalRankingKeySql("sal_push.observed_at"),
              "sal_push.observed_at",
              "PARTITION BY sal_push.artifact_id"
            )} AS push_canonical_sort
          FROM session_artifact_links sal_push
          WHERE sal_push.method IN (${BRANCH_PUSH_METHOD_SQL})
        ) ranked
        GROUP BY ranked.artifact_id
      )`;

const PUSHED_ARTIFACT_IDS_SQL = `(
        SELECT DISTINCT sal_push.artifact_id AS artifact_id
          FROM session_artifact_links sal_push
         WHERE sal_push.method IN (${BRANCH_PUSH_METHOD_SQL})
      )`;

export function activeWriteLinkSql(linkAlias: string, _artifactAlias: string) {
  return `${linkAlias}.method IN (${BRANCH_WRITE_METHOD_SQL})`;
}

export type BranchLinkRow = {
  repoFullName: string | null;
  branchName: string;
  hasLocalPublication?: boolean;
  successfulPushAt?: string | null;
  sessionId: string;
  sessionName: string | null;
  sessionLastActivityAt?: string | null;
  isPrimary: boolean;
  observedAt: string;
  activityAt: string;
  linesAdded: number | null;
  linesRemoved: number | null;
  filesChanged: number | null;
  ownerUserId: string | null;
  priority: Priority | null;
};

export type BranchPrRow = {
  repoFullName: string | null;
  branchName: string;
  prNumber: number | null;
  prUrl: string | null;
  title: string | null;
  state: string | null;
  isDraft: boolean | null;
  mergedAt: string | null;
  closedAt: string | null;
  openedAt: string | null;
  observedAt: string | null;
  linesAdded: number | null;
  linesRemoved: number | null;
  filesChanged: number | null;
};

export type BranchCommitRow = {
  repoFullName: string | null;
  branchName: string;
  sha: string;
  committedAt: string;
  message: string | null;
};

export type { BranchUsageTokenRow } from "./branch-usage-token-row.js";

export type BranchLifecycleEventRow = {
  repoFullName: string | null;
  branchName: string;
  sessionId: string;
  sessionStartedAt: string | null;
  sessionEndedAt: string | null;
  kind: BranchLifecycleBoundaryKind;
  observedAt: string | null;
  evidenceId: string | null;
  method: string | null;
};

export type BranchSessionTokenRow = {
  sessionId: string;
  branchCount: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsdEstimated: number | null;
  evenSplitCostUsd: number | null;
};

type BranchLinkSelectRow = {
  sessionId: string;
  isPrimary: boolean;
  observedAt: string;
  artifact: {
    repoFullName: string | null;
    branchName: string | null;
    firstPushedAt: string | null;
    artifactLinks: Array<{ id: string; observedAt: string }>;
    priority: Priority | null;
  };
  session: {
    lastActivityAt: string | null;
    endedAt: string | null;
    name: string | null;
    startedAt: string | null;
    userId: string | null;
  };
};

function mapBranchLinkRows(rows: BranchLinkSelectRow[]): BranchLinkRow[] {
  return rows.flatMap((row) => {
    const { branchName } = row.artifact;
    if (branchName === null) {
      return [];
    }
    return [
      {
        repoFullName: row.artifact.repoFullName,
        branchName,
        hasLocalPublication:
          row.artifact.firstPushedAt !== null ||
          row.artifact.artifactLinks.length > 0,
        successfulPushAt:
          row.artifact.artifactLinks[0]?.observedAt ??
          row.artifact.firstPushedAt,
        sessionId: row.sessionId,
        sessionName: row.session.name,
        sessionLastActivityAt: row.session.lastActivityAt,
        isPrimary: row.isPrimary,
        observedAt: row.observedAt,
        linesAdded: null,
        linesRemoved: null,
        filesChanged: null,
        activityAt:
          row.session.endedAt ?? row.session.startedAt ?? row.observedAt,
        ownerUserId: row.session.userId,
        priority: row.artifact.priority,
      },
    ];
  });
}

export function readLocalBranchLinkRows(
  prisma: DbHostPrisma
): Promise<BranchLinkRow[]> {
  return prisma.client
    .$queryRawUnsafe<BranchLinkRawRow[]>(
      `SELECT
         sal.session_id   AS session_id,
         sal.is_primary   AS is_primary,
         sal.observed_at  AS observed_at,
         a.repo_full_name AS repo_full_name,
         a.branch_name    AS branch_name,
         a.first_pushed_at AS first_pushed_at,
         a.priority       AS priority,
         s.last_activity_at AS last_activity_at,
         s.ended_at       AS ended_at,
         s.name           AS session_name,
         s.started_at     AS started_at,
         s.user_id        AS user_id,
         push.latest_push_observed_at AS latest_push_observed_at
       FROM session_artifact_links sal
       JOIN artifacts a
         ON a.id = sal.artifact_id
        AND a.kind = 'branch'
       JOIN sessions s
         ON s.id = sal.session_id
       LEFT JOIN ${LATEST_PUSH_PER_ARTIFACT_SQL} push
         ON push.artifact_id = a.id
       WHERE ${activeWriteLinkSql("sal", "a")}
         AND a.branch_name IS NOT NULL
       ORDER BY a.branch_name ASC, sal.observed_at DESC`
    )
    .then((rows) => mapBranchLinkRows(rows.map(toBranchLinkSelectRow)));
}

type BranchLinkRawRow = {
  session_id: string;
  is_primary: number | boolean;
  observed_at: string;
  repo_full_name: string | null;
  branch_name: string | null;
  first_pushed_at: string | null;
  priority: Priority | null;
  last_activity_at: string | null;
  ended_at: string | null;
  session_name: string | null;
  started_at: string | null;
  user_id: string | null;
  latest_push_observed_at: string | null;
};

function toBranchLinkSelectRow(row: BranchLinkRawRow): BranchLinkSelectRow {
  return {
    sessionId: row.session_id,
    isPrimary: Boolean(row.is_primary),
    observedAt: row.observed_at,
    artifact: {
      repoFullName: row.repo_full_name,
      branchName: row.branch_name,
      firstPushedAt: row.first_pushed_at,
      artifactLinks:
        row.latest_push_observed_at === null
          ? []
          : [{ id: "", observedAt: row.latest_push_observed_at }],
      priority: row.priority,
    },
    session: {
      lastActivityAt: row.last_activity_at,
      endedAt: row.ended_at,
      name: row.session_name,
      startedAt: row.started_at,
      userId: row.user_id,
    },
  };
}

export type BranchKeyRow = {
  repoFullName: string | null;
  branchName: string;
  hasLocalPublication?: boolean;
};

export function readDistinctBranchKeyRows(
  prisma: DbHostPrisma
): Promise<BranchKeyRow[]> {
  return prisma.client
    .$queryRawUnsafe<BranchKeyRawRow[]>(
      `SELECT DISTINCT
         a.repo_full_name  AS repo_full_name,
         a.branch_name     AS branch_name,
         a.first_pushed_at AS first_pushed_at,
         CASE WHEN push.artifact_id IS NULL THEN 0 ELSE 1 END AS has_push_link
       FROM artifacts a
       JOIN session_artifact_links sal
         ON sal.artifact_id = a.id
        AND ${activeWriteLinkSql("sal", "a")}
       LEFT JOIN ${PUSHED_ARTIFACT_IDS_SQL} push
         ON push.artifact_id = a.id
       WHERE a.kind = 'branch'
         AND a.branch_name IS NOT NULL`
    )
    .then((rows) => mapDistinctBranchKeyRows(rows.map(toBranchKeySelectRow)));
}

type BranchKeyRawRow = {
  repo_full_name: string | null;
  branch_name: string | null;
  first_pushed_at: string | null;
  has_push_link: number | bigint | boolean;
};

function toBranchKeySelectRow(row: BranchKeyRawRow): {
  repoFullName: string | null;
  branchName: string | null;
  firstPushedAt: string | null;
  artifactLinks: Array<{ id: string }>;
} {
  return {
    repoFullName: row.repo_full_name,
    branchName: row.branch_name,
    firstPushedAt: row.first_pushed_at,
    artifactLinks: Number(row.has_push_link) === 0 ? [] : [{ id: "" }],
  };
}

type BranchPrRawRow = {
  repo_full_name: string | null;
  branch_name: string;
  pr_number: number | bigint | null;
  pr_url: string | null;
  closed_at: string | null;
  opened_at: string | null;
  observed_at: string | null;
};

function mapBranchPrRawRows(rows: BranchPrRawRow[]): BranchPrRow[] {
  return rows.map((row) => ({
    repoFullName: row.repo_full_name,
    branchName: row.branch_name,
    prNumber: row.pr_number == null ? null : Number(row.pr_number),
    prUrl: row.pr_url,
    title: null,
    state: null,
    isDraft: null,
    mergedAt: null,
    closedAt: row.closed_at,
    openedAt: row.opened_at,
    observedAt: row.observed_at,
    linesAdded: null,
    linesRemoved: null,
    filesChanged: null,
  }));
}

export function readLocalBranchPrRows(
  prisma: DbHostPrisma
): Promise<BranchPrRow[]> {
  return prisma.client
    .$queryRawUnsafe<BranchPrRawRow[]>(
      `SELECT pr.repo_full_name, pr.branch_name, pr.pr_number, pr.pr_url,
              pr.closed_at, pr.opened_at, pr.observed_at
       FROM pull_requests pr
       WHERE pr.branch_name IS NOT NULL
         -- Push-evidence gate: PRs only appear for push-qualified branches.
         AND EXISTS (
           SELECT 1
           FROM session_artifact_links sal
           JOIN artifacts a ON a.id = sal.artifact_id AND a.kind = 'branch'
           WHERE a.branch_name = pr.branch_name
             AND a.repo_full_name IS NOT DISTINCT FROM pr.repo_full_name
             AND ${branchPushEvidenceSql("a")}
         )
       ORDER BY pr.branch_name ASC, pr.observed_at DESC NULLS LAST,
                pr.pr_number DESC NULLS LAST`
    )
    .then(mapBranchPrRawRows);
}

export function readLocalBranchCommitRows(
  prisma: DbHostPrisma
): Promise<BranchCommitRow[]> {
  return prisma.client
    .$queryRawUnsafe<
      {
        repo_full_name: string | null;
        branch_name: string;
        sha: string;
        committed_at: string;
        message: string | null;
      }[]
    >(
      `SELECT DISTINCT b.repo_full_name, b.branch_name,
              c.sha, c.committed_at, c.title AS message
       FROM session_artifact_links sal_b
       JOIN artifacts b ON b.id = sal_b.artifact_id AND b.kind = 'branch'
       JOIN session_artifact_links sal_c ON sal_c.session_id = sal_b.session_id
       JOIN artifacts c ON c.id = sal_c.artifact_id AND c.kind = 'commit'
       WHERE b.branch_name IS NOT NULL
         AND ${activeWriteLinkSql("sal_b", "b")}
         AND c.sha IS NOT NULL
         AND c.committed_at IS NOT NULL
       ORDER BY b.branch_name ASC, c.committed_at ASC`
    )
    .then((rows) =>
      rows.map((row) => ({
        repoFullName: row.repo_full_name,
        branchName: row.branch_name,
        sha: row.sha,
        committedAt: row.committed_at,
        message: row.message,
      }))
    );
}

export function readBranchTokenAggregateRows(
  prisma: DbHostPrisma,
  visibleKeys?: readonly BranchKeyRow[],
  denominatorKeys: readonly BranchKeyRow[] | undefined = visibleKeys
): Promise<BranchTokenAggregateRow[]> {
  return queryBranchTokenAggregateRows(
    prisma,
    activeWriteLinkSql,
    visibleKeys,
    denominatorKeys
  );
}

export function readLocalBranchLinkRowsForBranch(
  prisma: DbHostPrisma,
  key: BranchKeyRow
): Promise<BranchLinkRow[]> {
  return prisma.client.sessionArtifactLink
    .findMany({
      where: {
        method: { in: [...BRANCH_WRITE_METHOD_VALUES] },
        artifact: {
          kind: "branch",
          branchName: key.branchName,
          repoFullName: key.repoFullName,
        },
      },
      select: {
        sessionId: true,
        isPrimary: true,
        observedAt: true,
        artifact: {
          select: {
            repoFullName: true,
            branchName: true,
            firstPushedAt: true,
            artifactLinks: {
              where: { method: { in: [...BRANCH_PUSH_METHOD_VALUES] } },
              select: { id: true, observedAt: true },
              orderBy: { observedAt: "desc" },
              take: 1,
            },
            priority: true,
          },
        },
        session: {
          select: {
            lastActivityAt: true,
            endedAt: true,
            name: true,
            startedAt: true,
            userId: true,
          },
        },
      },
      orderBy: [{ observedAt: "desc" }],
    })
    .then(mapBranchLinkRows);
}

export function readLocalBranchPrRowsForBranch(
  prisma: DbHostPrisma,
  key: BranchKeyRow
): Promise<BranchPrRow[]> {
  return prisma.client
    .$queryRawUnsafe<BranchPrRawRow[]>(
      `SELECT pr.repo_full_name, pr.branch_name, pr.pr_number, pr.pr_url,
              pr.closed_at, pr.opened_at, pr.observed_at
       FROM pull_requests pr
       WHERE pr.branch_name = ?
         AND pr.repo_full_name IS NOT DISTINCT FROM ?
       ORDER BY pr.observed_at DESC NULLS LAST, pr.pr_number DESC NULLS LAST`,
      key.branchName,
      key.repoFullName
    )
    .then(mapBranchPrRawRows);
}

export function readBranchCommitRowsForSessions(
  prisma: DbHostPrisma,
  sessionIds: readonly string[],
  key: BranchKeyRow
): Promise<BranchCommitRow[]> {
  const ids = [...new Set(sessionIds)];
  if (ids.length === 0) {
    return Promise.resolve([]);
  }
  return prisma.client
    .$queryRawUnsafe<
      { sha: string; committed_at: string; message: string | null }[]
    >(
      `SELECT DISTINCT c.sha, c.committed_at, c.title AS message
       FROM session_artifact_links sal
       JOIN artifacts c ON c.id = sal.artifact_id AND c.kind = 'commit'
       WHERE ${jsonIdListInSql("sal.session_id")}
         AND c.sha IS NOT NULL
         AND c.committed_at IS NOT NULL
       ORDER BY c.committed_at ASC`,
      JSON.stringify(ids)
    )
    .then((rows) => {
      const bySha = new Map<string, BranchCommitRow>();
      for (const row of rows) {
        if (bySha.has(row.sha)) {
          continue;
        }
        bySha.set(row.sha, {
          repoFullName: key.repoFullName,
          branchName: key.branchName,
          sha: row.sha,
          committedAt: row.committed_at,
          message: row.message,
        });
      }
      return [...bySha.values()];
    });
}

export function readBranchTokenAggregateRowsForBranch(
  prisma: DbHostPrisma,
  key: BranchKeyRow,
  visibleKeys?: readonly BranchKeyRow[],
  denominatorKeys: readonly BranchKeyRow[] | undefined = visibleKeys
): Promise<BranchTokenAggregateRow[]> {
  return queryBranchTokenAggregateRowsForBranch(
    prisma,
    key,
    activeWriteLinkSql,
    visibleKeys,
    denominatorKeys
  );
}

export function readSessionBranchCounts(
  prisma: DbHostPrisma,
  sessionIds: readonly string[],
  denominatorKeys?: readonly BranchKeyRow[]
): Promise<Map<string, number>> {
  const ids = [...new Set(sessionIds)];
  if (ids.length === 0 || denominatorKeys?.length === 0) {
    return Promise.resolve(new Map());
  }
  const eligibilityCte = denominatorKeys
    ? `WITH eligible_branches AS (
         SELECT json_extract(value, '$.repoFullName') AS repo_full_name,
                json_extract(value, '$.branchName') AS branch_name
         FROM json_each(?)
       )`
    : "";
  const eligibilitySql = denominatorKeys
    ? `AND EXISTS (
             SELECT 1 FROM eligible_branches eb
             WHERE eb.branch_name = a.branch_name
               AND eb.repo_full_name IS a.repo_full_name
           )`
    : "";
  const idListJson = JSON.stringify(ids);
  const params = denominatorKeys
    ? [JSON.stringify(denominatorKeys), idListJson]
    : [idListJson];
  return prisma.client
    .$queryRawUnsafe<{ session_id: string; branch_count: number | bigint }[]>(
      `${eligibilityCte}
       SELECT session_id, COUNT(*) AS branch_count FROM (
         SELECT DISTINCT sal.session_id, a.repo_full_name, a.branch_name
         FROM session_artifact_links sal
         JOIN artifacts a ON a.id = sal.artifact_id AND a.kind = 'branch'
         WHERE a.branch_name IS NOT NULL
           AND ${jsonIdListInSql("sal.session_id")}
           AND ${activeWriteLinkSql("sal", "a")}
           ${eligibilitySql}
       )
       GROUP BY session_id`,
      ...params
    )
    .then((rows) => {
      const counts = new Map<string, number>();
      for (const row of rows) {
        counts.set(row.session_id, Number(row.branch_count));
      }
      return counts;
    });
}

export type BranchLifecycleEventRawRow = {
  link_id: string | null;
  session_id: string;
  relation: string | null;
  method: string | null;
  target_kind: BranchLifecycleTargetKind;
  repo_full_name: string | null;
  branch_name: string | null;
  observed_at: string | null;
  session_started_at: string | null;
  session_ended_at: string | null;
};

type BranchLifecycleTargetKind =
  | typeof ArtifactRefTargetKind.Branch
  | typeof ArtifactRefTargetKind.Commit
  | typeof ArtifactRefTargetKind.PullRequest;

export function readBranchLifecycleEventRowsForBranch(
  prisma: DbHostPrisma,
  key: BranchKeyRow
): Promise<BranchLifecycleEventRow[]> {
  return readBranchLifecycleEventRowsForBranchImpl(
    prisma,
    key,
    activeWriteLinkSql
  );
}

export function readBranchSessionTokenRowsForBranch(
  prisma: DbHostPrisma,
  key: BranchKeyRow,
  denominatorKeys?: readonly BranchKeyRow[]
): Promise<BranchSessionTokenRow[]> {
  return readBranchSessionTokenRowsForBranchImpl(
    prisma,
    key,
    activeWriteLinkSql,
    denominatorKeys
  );
}

export const BRANCH_LINKED_SESSION_SUBQUERY = `
  SELECT DISTINCT sal.session_id
  FROM session_artifact_links sal
  JOIN artifacts a ON a.id = sal.artifact_id AND a.kind = 'branch'
  WHERE a.branch_name IS NOT NULL
    AND ${activeWriteLinkSql("sal", "a")}`;

export function readBranchUsageTokenRows(
  prisma: DbHostPrisma
): Promise<BranchUsageTokenRow[]> {
  return readBranchUsageTokenRowsImpl(prisma, BRANCH_LINKED_SESSION_SUBQUERY);
}

export function readBranchAnalyticsTokenRows(
  prisma: DbHostPrisma
): Promise<BranchUsageTokenRow[]> {
  return readBranchAnalyticsTokenRowsImpl(
    prisma,
    BRANCH_LINKED_SESSION_SUBQUERY
  );
}

export function readBranchUsageEventRows(
  prisma: DbHostPrisma,
  bounds?: BranchUsageEventWindowBounds
): Promise<BranchUsageTokenRow[]> {
  return readBranchUsageEventRowsImpl(
    prisma,
    BRANCH_LINKED_SESSION_SUBQUERY,
    bounds
  );
}

export function mapBranchLifecycleEventRows(
  rows: BranchLifecycleEventRawRow[]
): BranchLifecycleEventRow[] {
  return mapBranchLifecycleEventRowsImpl(rows);
}

function mapDistinctBranchKeyRows(
  rows: ReadonlyArray<{
    repoFullName: string | null;
    branchName: string | null;
    firstPushedAt: string | null;
    artifactLinks: Array<{ id: string }>;
  }>
): BranchKeyRow[] {
  const byKey = new Map<string, BranchKeyRow>();
  for (const row of rows) {
    if (row.branchName === null) {
      continue;
    }
    const id = `${row.repoFullName ?? ""}\u0000${row.branchName}`;
    const hasLocalPublication =
      row.firstPushedAt !== null || row.artifactLinks.length > 0;
    const current = byKey.get(id);
    if (
      !current ||
      (current.hasLocalPublication !== true && hasLocalPublication)
    ) {
      byKey.set(id, {
        repoFullName: row.repoFullName,
        branchName: row.branchName,
        hasLocalPublication,
      });
    }
  }
  return [...byKey.values()];
}
