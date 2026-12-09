import { Prisma } from "@repo/database";
import { resolveCanonicalBranchMetricWindows } from "@repo/lib/branches/branch-list-metric-projection";
import {
  BranchCandidateActivity,
  branchCandidateActivityExpr,
} from "./branch-candidate-activity-sql";

export type BranchAnalyticsCohortWindow = {
  startDate?: Date;
  endDate?: Date;
  prior: { startAt: Date; endAt: Date } | null;
};

export function branchAnalyticsCohortWindow(
  query: { startDate?: Date; endDate?: Date },
  now: Date
): BranchAnalyticsCohortWindow | null {
  if (!(query.startDate || query.endDate)) {
    return null;
  }
  const { prior } = resolveCanonicalBranchMetricWindows({
    startDate: query.startDate,
    endDate: query.endDate,
    now,
  });
  return {
    startDate: query.startDate,
    endDate: query.endDate,
    prior:
      prior?.startAt == null
        ? null
        : { startAt: new Date(prior.startAt), endAt: new Date(prior.endAt) },
  };
}

export function branchAnalyticsCohortSpan(
  window: BranchAnalyticsCohortWindow
): {
  startDate?: Date;
  endDate?: Date;
} {
  return {
    startDate: window.prior?.startAt ?? window.startDate,
    endDate: window.endDate,
  };
}

export function isInBranchAnalyticsCohortWindow(
  lastActivityAt: Date | null,
  window: BranchAnalyticsCohortWindow,
  evaluationNow: Date
): boolean {
  if (!lastActivityAt || lastActivityAt > evaluationNow) {
    return true;
  }
  const inRequested = !(
    (window.startDate && lastActivityAt < window.startDate) ||
    (window.endDate && lastActivityAt > window.endDate)
  );
  return (
    inRequested ||
    (window.prior !== null &&
      lastActivityAt >= window.prior.startAt &&
      lastActivityAt < window.prior.endAt)
  );
}

export function branchAnalyticsCohortWindowSql(
  window: BranchAnalyticsCohortWindow,
  evaluationNow: Date
): Prisma.Sql {
  const instant = branchCandidateActivityExpr(BranchCandidateActivity.Stored);
  const requested = [
    ...(window.startDate
      ? [Prisma.sql`${instant} >= ${window.startDate}`]
      : []),
    ...(window.endDate ? [Prisma.sql`${instant} <= ${window.endDate}`] : []),
  ];
  const prior = window.prior
    ? [
        Prisma.sql`(${instant} >= ${window.prior.startAt} AND ${instant} < ${window.prior.endAt})`,
      ]
    : [];
  return Prisma.sql`(${Prisma.join(
    [
      Prisma.sql`${instant} IS NULL`,
      Prisma.sql`${instant} > ${evaluationNow}`,
      Prisma.sql`(${Prisma.join(requested, " AND ")})`,
      ...prior,
    ],
    " OR "
  )})`;
}
