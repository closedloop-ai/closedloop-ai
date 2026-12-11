import type { BranchLastActiveCohort } from "@repo/api/src/types/branch-list-cohort";
import {
  BranchListCohortScope,
  branchLastActiveCohortSchema,
} from "@repo/api/src/types/branch-list-cohort";
import { BranchMetricAvailability } from "@repo/api/src/types/branch-metrics";
import type { BranchRow } from "./branch-row";

export const BranchCohortNoticeKind = {
  Hidden: "hidden",
  Complete: "complete",
  Partial: "partial",
  Unavailable: "unavailable",
  Updating: "updating",
  UpdateFailed: "update_failed",
} as const;
export type BranchCohortNoticeKind =
  (typeof BranchCohortNoticeKind)[keyof typeof BranchCohortNoticeKind];

export type BranchCohortNoticeModel =
  | {
      kind:
        | typeof BranchCohortNoticeKind.Hidden
        | typeof BranchCohortNoticeKind.Unavailable
        | typeof BranchCohortNoticeKind.Updating
        | typeof BranchCohortNoticeKind.UpdateFailed;
      total: number;
    }
  | {
      kind: typeof BranchCohortNoticeKind.Complete;
      total: number;
      knownInWindow: number;
      retainedUnavailable: number;
    }
  | {
      kind: typeof BranchCohortNoticeKind.Partial;
      total: number;
      retainedUnavailable: number;
    };

export function resolveBranchCohortNotice(input: {
  rows: readonly BranchRow[];
  total: number;
  cohortKey: string;
  hasData: boolean;
  hasFiniteWindow: boolean;
  isPlaceholderData: boolean;
  placeholderFailed: boolean;
  completeCorpus: boolean;
  renderNow?: string | number | Date;
  producerCohort?: unknown;
}): BranchCohortNoticeModel {
  if (!(input.hasData && input.hasFiniteWindow)) {
    return { kind: BranchCohortNoticeKind.Hidden, total: input.total };
  }
  if (input.isPlaceholderData) {
    return {
      kind: input.placeholderFailed
        ? BranchCohortNoticeKind.UpdateFailed
        : BranchCohortNoticeKind.Updating,
      total: input.total,
    };
  }
  if (input.completeCorpus) {
    const retainedUnavailable = countUnavailableRows(
      input.rows,
      input.renderNow ?? Date.now()
    );
    if (retainedUnavailable === 0) {
      return { kind: BranchCohortNoticeKind.Hidden, total: input.total };
    }
    return {
      kind: BranchCohortNoticeKind.Complete,
      total: input.total,
      knownInWindow: input.total - retainedUnavailable,
      retainedUnavailable,
    };
  }
  const parsed = branchLastActiveCohortSchema.safeParse(input.producerCohort);
  if (parsed.success) {
    const resolved = noticeFromProducer(
      parsed.data,
      input.total,
      input.cohortKey
    );
    if (resolved) {
      return resolved;
    }
  }
  const visibleUnavailable = countUnavailableRows(
    input.rows,
    input.renderNow ?? Date.now()
  );
  if (visibleUnavailable > 0) {
    return {
      kind: BranchCohortNoticeKind.Partial,
      total: input.total,
      retainedUnavailable: visibleUnavailable,
    };
  }
  return { kind: BranchCohortNoticeKind.Unavailable, total: input.total };
}

export function resolveBranchCohortEvaluationNow(
  producerNow: string | undefined,
  responseNow?: string,
  fallbackNow: number = Date.now()
): number {
  return instantMs(producerNow) ?? instantMs(responseNow) ?? fallbackNow;
}

function noticeFromProducer(
  cohort: BranchLastActiveCohort,
  total: number,
  cohortKey: string
): BranchCohortNoticeModel | null {
  if (cohort.total !== total) {
    return null;
  }
  if (cohort.cohortKey !== cohortKey) {
    return null;
  }
  if (cohort.scope !== BranchListCohortScope.RequestFilters) {
    return null;
  }
  if (
    cohort.knownInWindow.state !== BranchMetricAvailability.Complete ||
    cohort.retainedUnavailable.state !== BranchMetricAvailability.Complete
  ) {
    return { kind: BranchCohortNoticeKind.Unavailable, total };
  }
  if (cohort.retainedUnavailable.value === 0) {
    return { kind: BranchCohortNoticeKind.Hidden, total };
  }
  return {
    kind: BranchCohortNoticeKind.Complete,
    total,
    knownInWindow: cohort.knownInWindow.value,
    retainedUnavailable: cohort.retainedUnavailable.value,
  };
}

function countUnavailableRows(
  rows: readonly BranchRow[],
  renderNow: string | number | Date
): number {
  const now = instantMs(renderNow);
  return rows.filter((row) => {
    const occurredAt = instantMs(row.lastActivityAt);
    return occurredAt === null || now === null || occurredAt > now;
  }).length;
}

function instantMs(value: string | number | Date | undefined): number | null {
  if (value === undefined || value === "") {
    return null;
  }
  let parsed: number;
  if (value instanceof Date) {
    parsed = value.getTime();
  } else if (typeof value === "number") {
    parsed = value;
  } else {
    parsed = Date.parse(value);
  }
  return Number.isFinite(parsed) ? parsed : null;
}
