import { BranchStatus } from "@repo/api/src/types/branch";
import { GitHubPRState } from "@repo/api/src/types/github";
import { Prisma } from "@repo/database";
import { selectedObservedAssociatedPullRequestExists } from "../branch-associated-pull-request-sql";

export type BranchFilterStatus =
  | typeof BranchStatus.Open
  | typeof BranchStatus.Merged
  | typeof BranchStatus.Closed
  | typeof BranchStatus.Draft;

export function branchCandidateStatusClause(
  status: BranchFilterStatus
): Prisma.Sql {
  switch (status) {
    case BranchStatus.Draft:
      return Prisma.sql`(
        ${selectedObservedAssociatedPullRequestExists([
          Prisma.sql`pr.is_draft = TRUE`,
        ])}
        OR (
          a.status IS DISTINCT FROM ${GitHubPRState.Merged}
          AND a.status IS DISTINCT FROM ${GitHubPRState.Closed}
          AND NOT ${selectedObservedAssociatedPullRequestExists()}
        )
      )`;
    case BranchStatus.Merged:
      return Prisma.sql`(
        ${selectedObservedAssociatedPullRequestExists([
          Prisma.sql`pr.is_draft = FALSE`,
          Prisma.sql`(
            pr.pr_state = ${GitHubPRState.Merged}::"GitHubPRState"
            OR pr.merged_at IS NOT NULL
          )`,
        ])}
        OR (
          a.status = ${GitHubPRState.Merged}
          AND NOT ${selectedObservedAssociatedPullRequestExists()}
        )
      )`;
    case BranchStatus.Closed:
      return Prisma.sql`(
        ${selectedObservedAssociatedPullRequestExists([
          Prisma.sql`pr.is_draft = FALSE`,
          Prisma.sql`pr.pr_state = ${GitHubPRState.Closed}::"GitHubPRState"`,
          Prisma.sql`pr.merged_at IS NULL`,
        ])}
        OR (
          a.status = ${GitHubPRState.Closed}
          AND (
            NOT ${selectedObservedAssociatedPullRequestExists()}
            OR ${selectedObservedAssociatedPullRequestExists([
              Prisma.sql`pr.is_draft = FALSE`,
              Prisma.sql`pr.pr_state <> ${GitHubPRState.Merged}::"GitHubPRState"`,
              Prisma.sql`pr.merged_at IS NULL`,
            ])}
          )
        )
      )`;
    case BranchStatus.Open:
      return Prisma.sql`(
        a.status <> ${GitHubPRState.Closed}
        AND ${selectedObservedAssociatedPullRequestExists([
          Prisma.sql`pr.is_draft = FALSE`,
          Prisma.sql`pr.pr_state NOT IN (
            ${GitHubPRState.Merged}::"GitHubPRState",
            ${GitHubPRState.Closed}::"GitHubPRState"
          )`,
          Prisma.sql`pr.merged_at IS NULL`,
        ])}
      )`;
    default:
      return unsupportedBranchStatusClause(status);
  }
}

function unsupportedBranchStatusClause(_status: never): Prisma.Sql {
  return Prisma.sql`FALSE`;
}
