import { GitHubFetchMechanism } from "@repo/api/src/types/github-read-model";
import { Prisma, withDb } from "@repo/database";
import { DESKTOP_PR_FETCHABLE_FACT_COLUMNS } from "@/lib/desktop-pull-request-facts";

export type UnresolvableStubRow = {
  id: string;
  organizationId: string;
  repositoryFullName: string | null;
  number: number;
  lastVerifiedAt: Date;
  lastRefreshAttemptAt: Date;
};

export type ClearedStubRow = {
  id: string;
  organizationId: string;
  repositoryFullName: string | null;
};

export type UnresolvableStubGroup = {
  organizationId: string;
  repositoryFullName: string | null;
  eligibleCount: bigint;
  selectedCount: bigint;
  desktopStubBacklog: bigint;
};

export type UnresolvableStubPopulation = {
  groups: UnresolvableStubGroup[];
  eligibleTotal: number;
  selectedTotal: number;
  truncated: boolean;
};

export function unresolvableStubPredicateSql(cutoff: Date): Prisma.Sql {
  return Prisma.sql`
    ${desktopFactlessStubSql()}
    AND prd.last_refresh_attempt_at > prd.last_verified_at
    AND prd.last_refresh_attempt_at < ${cutoff}
  `;
}

export function selectUnresolvableStubs(
  cutoff: Date
): Promise<UnresolvableStubRow[]> {
  return withDb((db) =>
    db.$queryRaw<UnresolvableStubRow[]>(Prisma.sql`
      SELECT
        prd.id,
        prd.organization_id AS "organizationId",
        prd.repository_full_name AS "repositoryFullName",
        prd.number,
        prd.last_verified_at AS "lastVerifiedAt",
        prd.last_refresh_attempt_at AS "lastRefreshAttemptAt"
      FROM pull_request_detail prd
      WHERE ${unresolvableStubPredicateSql(cutoff)}
      ORDER BY ${STUB_SELECTION_ORDER_SQL}
    `)
  );
}

export function summarizeUnresolvableStubs(
  cutoff: Date,
  limit: number | null
): Promise<UnresolvableStubPopulation> {
  return withDb(async (db) => {
    const groups = await db.$queryRaw<UnresolvableStubGroup[]>(Prisma.sql`
      WITH eligible AS (
        SELECT
          prd.id,
          prd.organization_id,
          prd.repository_full_name,
          prd.last_refresh_attempt_at
        FROM pull_request_detail prd
        WHERE ${unresolvableStubPredicateSql(cutoff)}
      ),
      selected AS (
        -- Aliased to prd so this window is spelled by the SAME constant the
        -- apply's is, rather than by a second copy that could drift from it.
        SELECT prd.id
        FROM eligible prd
        ORDER BY ${STUB_SELECTION_ORDER_SQL}
        ${limitSql(limit)}
      ),
      backlog AS (
        SELECT
          prd.organization_id,
          prd.repository_full_name,
          count(*) AS backlog
        FROM pull_request_detail prd
        WHERE ${desktopFactlessStubSql()}
        GROUP BY prd.organization_id, prd.repository_full_name
      )
      SELECT
        eligible.organization_id AS "organizationId",
        eligible.repository_full_name AS "repositoryFullName",
        count(*) AS "eligibleCount",
        count(selected.id) AS "selectedCount",
        coalesce(max(backlog.backlog), 0) AS "desktopStubBacklog"
      FROM eligible
      LEFT JOIN selected ON selected.id = eligible.id
      LEFT JOIN backlog
        ON backlog.organization_id = eligible.organization_id
        AND backlog.repository_full_name IS NOT DISTINCT FROM eligible.repository_full_name
      GROUP BY eligible.organization_id, eligible.repository_full_name
      ORDER BY count(selected.id) DESC, count(*) DESC
    `);
    return foldPopulation(groups);
  });
}

export function applyStampBackfill(input: {
  runId: string;
  cutoff: Date;
  limit: number | null;
}): Promise<ClearedStubRow[]> {
  return withDb((db) =>
    db.$queryRaw<ClearedStubRow[]>(Prisma.sql`
      WITH selected AS (
        SELECT prd.id, prd.organization_id, prd.last_verified_at, prd.pr_state
        FROM pull_request_detail prd
        WHERE ${unresolvableStubPredicateSql(input.cutoff)}
        ORDER BY ${STUB_SELECTION_ORDER_SQL}
        ${limitSql(input.limit)}
        FOR UPDATE
      ),
      captured AS (
        INSERT INTO pull_request_verification_stamp_backfill (
          run_id,
          pull_request_detail_id,
          organization_id,
          prior_last_verified_at,
          prior_pr_state
        )
        SELECT
          ${input.runId}::uuid,
          selected.id,
          selected.organization_id,
          selected.last_verified_at,
          selected.pr_state
        FROM selected
        RETURNING pull_request_detail_id
      )
      UPDATE pull_request_detail
      SET last_verified_at = NULL
      WHERE id IN (SELECT pull_request_detail_id FROM captured)
      RETURNING
        id,
        organization_id AS "organizationId",
        repository_full_name AS "repositoryFullName"
    `)
  );
}

export function revertStampBackfill(runId: string): Promise<RevertResult> {
  return withDb(async (db) => {
    const [counts] = await db.$queryRaw<
      { closedCount: bigint; restoredCount: bigint }[]
    >(Prisma.sql`
      WITH closed AS (
        UPDATE pull_request_verification_stamp_backfill
        SET reverted_at = now()
        WHERE run_id = ${runId}::uuid AND reverted_at IS NULL
        RETURNING pull_request_detail_id, prior_last_verified_at
      ),
      restored AS (
        UPDATE pull_request_detail prd
        SET last_verified_at = closed.prior_last_verified_at
        FROM closed
        WHERE prd.id = closed.pull_request_detail_id
          AND prd.last_verified_at IS NULL
        RETURNING prd.id
      )
      SELECT
        (SELECT count(*) FROM closed) AS "closedCount",
        (SELECT count(*) FROM restored) AS "restoredCount"
    `);
    return {
      closedCount: Number(counts?.closedCount ?? 0),
      restoredCount: Number(counts?.restoredCount ?? 0),
    };
  });
}

export type RevertResult = { closedCount: number; restoredCount: number };

const STUB_SELECTION_ORDER_SQL = Prisma.sql`prd.last_refresh_attempt_at ASC, prd.id ASC`;

function desktopFactlessStubSql(): Prisma.Sql {
  return Prisma.sql`prd.fetch_mechanism = ${GitHubFetchMechanism.DesktopSync}
    AND ${factlessColumnsSql()}`;
}

function factlessColumnsSql(): Prisma.Sql {
  return Prisma.sql`(${Prisma.join(
    DESKTOP_PR_FETCHABLE_FACT_COLUMNS.map(
      (column) => Prisma.sql`prd.${Prisma.raw(column)} IS NULL`
    ),
    " AND "
  )})`;
}

function limitSql(limit: number | null): Prisma.Sql {
  if (limit === null) {
    return Prisma.empty;
  }
  return Prisma.sql`LIMIT ${Math.max(1, Math.trunc(limit))}`;
}

function foldPopulation(
  groups: UnresolvableStubGroup[]
): UnresolvableStubPopulation {
  let eligibleTotal = 0;
  let selectedTotal = 0;
  for (const group of groups) {
    eligibleTotal += Number(group.eligibleCount);
    selectedTotal += Number(group.selectedCount);
  }
  return {
    groups,
    eligibleTotal,
    selectedTotal,
    truncated: selectedTotal < eligibleTotal,
  };
}
