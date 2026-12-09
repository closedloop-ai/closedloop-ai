import { Prisma } from "@repo/database";
import { canonicalBranchActivityAtomEligibilitySql } from "./branch-activity-canonical-read";
import { branchLinkedSessionLastActivitySql } from "./branch-contribution-sql";

export const BranchCandidateActivity = {
  Live: "live",
  Stored: "stored",
} as const;
export type BranchCandidateActivity =
  (typeof BranchCandidateActivity)[keyof typeof BranchCandidateActivity];

export function branchCandidateActivityExpr(
  activity: BranchCandidateActivity
): Prisma.Sql {
  if (activity === BranchCandidateActivity.Stored) {
    return Prisma.sql`b.last_activity_at`;
  }
  return Prisma.sql`COALESCE(
    latest_activity_atom.occurred_at,
    linked_session_activity.last_activity_at
  )`;
}

export function branchCandidateSortActivityExpr(
  evaluationNow: Date,
  activity: BranchCandidateActivity
): Prisma.Sql {
  return Prisma.sql`CASE
    WHEN ${branchCandidateActivityExpr(activity)} > ${evaluationNow} THEN NULL
    ELSE ${branchCandidateActivityExpr(activity)}
  END`;
}

export function branchCandidateActivityJoinsSql(
  activity: BranchCandidateActivity
): Prisma.Sql {
  if (activity === BranchCandidateActivity.Stored) {
    return Prisma.empty;
  }
  return Prisma.sql`
    LEFT JOIN LATERAL (
      SELECT
        atom.version,
        atom.source,
        atom.source_event_id,
        atom.occurred_at,
        atom.activity_kind,
        atom.attribution_kind,
        atom.pull_request_detail_id,
        atom.completeness,
        atom.created_at
      FROM branch_activity_atoms atom
      WHERE atom.organization_id = a.organization_id
        AND atom.branch_artifact_id = a.id
        AND ${canonicalBranchActivityAtomEligibilitySql(
          Prisma.sql`a.organization_id`,
          Prisma.sql`a.id`
        )}
      ORDER BY atom.occurred_at DESC, atom.source ASC, atom.source_event_id ASC
      LIMIT 1
    ) latest_activity_atom ON TRUE
    -- ISS-12775: LIMIT 1 (the subquery has at most one row) keeps it from being
    -- pulled up, so the WHERE gates it once per row. Pulled up, prod ran the
    -- session fallback for all 8,568 candidates when 873 had no atom.
    LEFT JOIN LATERAL (
      SELECT ${branchLinkedSessionLastActivitySql()} AS last_activity_at
      WHERE latest_activity_atom.occurred_at IS NULL
      LIMIT 1
    ) linked_session_activity ON TRUE
  `;
}
