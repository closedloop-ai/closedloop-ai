import {
  type BranchLastActiveCohort,
  type BranchListCohortScope,
  branchLastActiveCohortSchema,
  completeBranchLastActiveCohort,
} from "@repo/api/src/types/branch-list-cohort";
import { log } from "@repo/observability/log";
import {
  EmissionRollupCause,
  FixedWindowEmissionThrottle,
} from "@/lib/observability/fixed-window-emission-throttle";

export function buildBranchLastActiveCohort(
  input: {
    scope: BranchListCohortScope;
    cohortKey: string;
    evaluationNow: Date;
    total: number;
    retainedUnavailable: number;
  },
  context: { organizationId: string }
): BranchLastActiveCohort {
  const cohort = completeBranchLastActiveCohort(input);
  const parsed = branchLastActiveCohortSchema.safeParse(cohort);
  try {
    throttle.drainExpired(Date.now());
    if (!parsed.success) {
      reportInvalidCohort(
        cohort,
        parsed.error.issues.map((issue) => ({
          code: issue.code,
          path: issue.path.join("."),
        })),
        context.organizationId
      );
    }
  } catch (error) {
    reportingFailed(context.organizationId, error);
  }
  return cohort;
}

export function reportUnkeyedBranchLastActiveCohort(
  input: {
    scope: BranchListCohortScope;
    total: number;
    issues: readonly { code: string; path: readonly PropertyKey[] }[];
  },
  context: { organizationId: string }
): void {
  try {
    throttle.drainExpired(Date.now());
    reportInvalidCohort(
      { scope: input.scope, total: input.total },
      input.issues.map((issue) => ({
        code: issue.code,
        path: issue.path.join("."),
      })),
      context.organizationId
    );
  } catch (error) {
    reportingFailed(context.organizationId, error);
  }
}

export function resetBranchLastActiveCohortThrottle(): void {
  throttle.clear();
}

export const BRANCH_LAST_ACTIVE_COHORT_INVALID_EVENT =
  "branch_last_active_cohort_invalid";

type CohortIssue = { code: string; path: string };

type CohortDetectionScope = {
  organizationId: string;
  scope: BranchListCohortScope;
  issues: readonly CohortIssue[];
};

function reportInvalidCohort(
  cohort: Pick<BranchLastActiveCohort, "scope" | "total"> & {
    cohortKey?: string;
  },
  issues: readonly CohortIssue[],
  organizationId: string
): void {
  const detectionScope: CohortDetectionScope = {
    organizationId,
    scope: cohort.scope,
    issues,
  };
  const decision = throttle.record(
    `${organizationId}${KEY_DELIMITER}${issueSignature(issues)}`,
    detectionScope,
    Date.now()
  );
  if (decision.flushedSuppressedCount > 0) {
    emitAggregate(
      detectionScope,
      decision.flushedSuppressedCount,
      EmissionRollupCause.Window
    );
  }
  if (!decision.emit) {
    return;
  }
  log.warn(BRANCH_LAST_ACTIVE_COHORT_INVALID_EVENT, {
    ...detectionScope,
    total: cohort.total,
    ...(cohort.cohortKey === undefined
      ? {}
      : { cohortKeyLength: cohort.cohortKey.length }),
    occurrences: 1,
  });
}

function emitAggregate(
  detectionScope: CohortDetectionScope,
  occurrences: number,
  flushedBy: EmissionRollupCause
): void {
  log.warn(BRANCH_LAST_ACTIVE_COHORT_INVALID_EVENT, {
    ...detectionScope,
    occurrences,
    aggregated: true,
    flushedBy,
  });
}

function issueSignature(issues: readonly CohortIssue[]): string {
  const tokens = [
    ...new Set(
      issues.map((issue) =>
        `${issue.code}:${issue.path}`.slice(0, MAX_SIGNATURE_TOKEN_LENGTH)
      )
    ),
  ].sort();
  const kept = tokens.slice(0, MAX_SIGNATURE_TOKENS);
  return (
    kept.join(TOKEN_DELIMITER) +
    (tokens.length > kept.length ? SIGNATURE_OVERFLOW_MARKER : "")
  );
}

const KEY_DELIMITER = "|";
const TOKEN_DELIMITER = ",";
const MAX_SIGNATURE_TOKENS = 4;
const MAX_SIGNATURE_TOKEN_LENGTH = 48;
const SIGNATURE_OVERFLOW_MARKER = "+";

const throttle = new FixedWindowEmissionThrottle<CohortDetectionScope>({
  onFlush: (detectionScope, suppressedCount, cause) =>
    emitAggregate(detectionScope, suppressedCount, cause),
});

function reportingFailed(organizationId: string, error: unknown): void {
  log.warn("[branch-last-active-cohort] Failed to report an invalid cohort", {
    event: BRANCH_LAST_ACTIVE_COHORT_INVALID_EVENT,
    organizationId,
    error: error instanceof Error ? error.message : String(error),
  });
}
