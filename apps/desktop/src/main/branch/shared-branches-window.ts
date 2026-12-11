import type { BranchRow } from "@repo/api/src/types/branch";
import {
  BranchLastActiveClassification,
  classifyBranchLastActive,
} from "@repo/api/src/types/branch-list-cohort";
import { normalizeRepoFullName } from "@repo/api/src/types/branch-repository";
import {
  compareListQueryText,
  ListQueryTextOrdering,
  listQueryWindowBoundMs,
} from "@repo/api/src/types/list-query-ordering-semantics";
import type { SharedBranchesQuery } from "../../shared/shared-branches-contract.js";
import type { BranchUsageEventWindowBounds } from "../database/branch-usage-event-window-sql.js";

export function hasUnsupportedCloudFilter(
  request: SharedBranchesQuery
): boolean {
  return Boolean(
    request.userId ||
      request.teamId ||
      request.projectId ||
      request.contributorUserId
  );
}

function parseWindowBoundMs(value: string | undefined): number | null {
  if (!value) {
    return null;
  }
  const ms = listQueryWindowBoundMs(value);
  return Number.isNaN(ms) ? null : ms;
}

export function filterBranchItemsByWindow(
  items: BranchRow[],
  request: SharedBranchesQuery,
  evaluationNow: Date = new Date()
): BranchRow[] {
  const startMs = parseWindowBoundMs(request.startDate);
  const endMs = parseWindowBoundMs(request.endDate);
  if (startMs == null && endMs == null) {
    return items;
  }
  return items.filter(
    (item) =>
      classifyBranchItemLastActive(item, request, evaluationNow) !==
      BranchLastActiveClassification.KnownOutOfWindow
  );
}

export function countRetainedUnavailableBranches(
  items: readonly BranchRow[],
  request: SharedBranchesQuery,
  evaluationNow: Date
): number {
  return items.filter(
    (item) =>
      classifyBranchItemLastActive(item, request, evaluationNow) ===
      BranchLastActiveClassification.RetainedUnavailable
  ).length;
}

export function sortBranchItemsByLastActive(
  items: readonly BranchRow[],
  request: SharedBranchesQuery,
  evaluationNow: Date
): BranchRow[] {
  return [...items].sort((left, right) => {
    const leftMs = trustedLastActiveMs(left, request, evaluationNow);
    const rightMs = trustedLastActiveMs(right, request, evaluationNow);
    if (leftMs !== rightMs) {
      if (leftMs === null) {
        return 1;
      }
      if (rightMs === null) {
        return -1;
      }
      return rightMs - leftMs;
    }
    return compareBranchIdentity(left, right);
  });
}

function trustedLastActiveMs(
  item: BranchRow,
  request: SharedBranchesQuery,
  evaluationNow: Date
): number | null {
  if (
    classifyBranchItemLastActive(item, request, evaluationNow) ===
    BranchLastActiveClassification.RetainedUnavailable
  ) {
    return null;
  }
  const value =
    item.canonicalLastActiveAt === undefined
      ? item.lastActivityAt
      : item.canonicalLastActiveAt.value;
  const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function compareBranchIdentity(left: BranchRow, right: BranchRow): number {
  return (
    compareListQueryText(
      normalizeRepoFullName(left.repoFullName ?? ""),
      normalizeRepoFullName(right.repoFullName ?? ""),
      ListQueryTextOrdering.Collated
    ) ||
    compareListQueryText(
      left.branchName,
      right.branchName,
      ListQueryTextOrdering.Collated
    ) ||
    compareListQueryText(left.id, right.id, ListQueryTextOrdering.Collated)
  );
}

function classifyBranchItemLastActive(
  item: BranchRow,
  request: SharedBranchesQuery,
  evaluationNow: Date
): BranchLastActiveClassification {
  return classifyBranchLastActive(
    {
      canonical: item.canonicalLastActiveAt,
      legacy: item.lastActivityAt,
    },
    {
      evaluationNow,
      startDate: request.startDate,
      endDate: request.endDate,
    }
  );
}

export function collectSessionIds(items: BranchRow[]): Set<string> {
  const ids = new Set<string>();
  for (const item of items) {
    for (const sessionId of item.sessionIds) {
      ids.add(sessionId);
    }
  }
  return ids;
}

export function filterEventRowsByEventWindow<
  Row extends { createdAt: string | null },
>(rows: Row[], request: SharedBranchesQuery): Row[] {
  const startMs = parseWindowBoundMs(request.startDate);
  const endMs = parseWindowBoundMs(request.endDate);
  if (startMs == null && endMs == null) {
    return rows;
  }
  return rows.filter((row) => {
    if (!row.createdAt) {
      return false;
    }
    const ms = Date.parse(row.createdAt);
    if (Number.isNaN(ms)) {
      return false;
    }
    if (startMs != null && ms < startMs) {
      return false;
    }
    return endMs == null || ms <= endMs;
  });
}

export function isDateWindowActive(request: SharedBranchesQuery): boolean {
  return (
    parseWindowBoundMs(request.startDate) != null ||
    parseWindowBoundMs(request.endDate) != null
  );
}

export function eventWindowSqlBounds(
  request: SharedBranchesQuery
): BranchUsageEventWindowBounds | undefined {
  const startMs = parseWindowBoundMs(request.startDate);
  const endMs = parseWindowBoundMs(request.endDate);
  if (startMs == null && endMs == null) {
    return;
  }
  return {
    ...(startMs == null ? {} : { startIso: new Date(startMs).toISOString() }),
    ...(endMs == null ? {} : { endIso: new Date(endMs).toISOString() }),
  };
}
