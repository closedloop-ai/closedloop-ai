import { Prisma, type TransactionClient, withDb } from "@repo/database";
import {
  olderThanReconcileFreshnessFloorSql,
  reconcileLeaseIsFreeSql,
} from "./github-comment-reconcile";

export type PullRequestCommentsReconcileMarker = {
  reconciledAt: Date | null;
  latestAttemptFailed: boolean;
  attemptDue: boolean;
};

export async function readPullRequestCommentsReconcileMarker(
  organizationId: string,
  pullRequestDetailId: string
): Promise<PullRequestCommentsReconcileMarker | null> {
  const rows = await withDb((db) =>
    db.$queryRaw<PullRequestCommentsReconcileMarker[]>(Prisma.sql`
      SELECT
        "comments_reconciled_at" AS "reconciledAt",
        ${latestAttemptFailedSql()} AS "latestAttemptFailed",
        ${olderThanReconcileFreshnessFloorSql(Prisma.raw('"comments_reconcile_attempted_at"'))} AS "attemptDue"
      FROM "pull_request_detail"
      WHERE "id" = ${pullRequestDetailId}::uuid
        AND "organization_id" = ${organizationId}::uuid
    `)
  );
  return rows[0] ?? null;
}

export async function readPullRequestsWithFailedLatestAttempt(
  db: Pick<TransactionClient, "$queryRaw">,
  organizationId: string,
  pullRequestDetailIds: readonly string[]
): Promise<ReadonlySet<string>> {
  if (pullRequestDetailIds.length === 0) {
    return new Set();
  }
  const rows = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT "id"::text AS "id"
    FROM "pull_request_detail"
    WHERE "id" = ANY(${[...pullRequestDetailIds]}::uuid[])
      AND "organization_id" = ${organizationId}::uuid
      AND ${latestAttemptFailedSql()}
  `);
  return new Set(rows.map((row) => row.id));
}

function latestAttemptFailedSql(): Prisma.Sql {
  return Prisma.sql`(
    "comments_reconcile_attempted_at" IS NOT NULL
    AND (
      "comments_reconciled_at" IS NULL
      OR "comments_reconcile_attempted_at" > "comments_reconciled_at"
    )
    AND ${reconcileLeaseIsFreeSql(Prisma.raw('"comments_reconcile_claimed_at"'))}
  )`;
}
