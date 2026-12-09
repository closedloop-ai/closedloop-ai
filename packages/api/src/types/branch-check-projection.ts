import type { StatusCheckRollupFailureReason } from "./github-status.js";

export const BranchViewCheckKind = {
  CheckRun: "check_run",
  StatusContext: "status_context",
} as const;
export type BranchViewCheckKind =
  (typeof BranchViewCheckKind)[keyof typeof BranchViewCheckKind];

export const BranchViewChecksProviderState = {
  Available: "available",
  NoChecks: "no_checks",
  ProviderUnavailable: "provider_unavailable",
} as const;
export type BranchViewChecksProviderState =
  (typeof BranchViewChecksProviderState)[keyof typeof BranchViewChecksProviderState];

export type BranchViewCheck = {
  id: string;
  kind: BranchViewCheckKind;
  name: string;
  status: string | null;
  conclusion: string | null;
  targetUrl: string | null;
};

export const CheckRowOutcomeBucket = {
  Passed: "passed",
  Failed: "failed",
  Pending: "pending",
  Inconclusive: "inconclusive",
} as const;
export type CheckRowOutcomeBucket =
  (typeof CheckRowOutcomeBucket)[keyof typeof CheckRowOutcomeBucket];

const CHECK_ROW_OUTCOME_BUCKET: Record<string, CheckRowOutcomeBucket> = {
  SUCCESS: CheckRowOutcomeBucket.Passed,
  FAILURE: CheckRowOutcomeBucket.Failed,
  ERROR: CheckRowOutcomeBucket.Failed,
  TIMED_OUT: CheckRowOutcomeBucket.Failed,
  ACTION_REQUIRED: CheckRowOutcomeBucket.Failed,
  STARTUP_FAILURE: CheckRowOutcomeBucket.Failed,
  CANCELLED: CheckRowOutcomeBucket.Inconclusive,
  SKIPPED: CheckRowOutcomeBucket.Inconclusive,
  STALE: CheckRowOutcomeBucket.Inconclusive,
  NEUTRAL: CheckRowOutcomeBucket.Inconclusive,
  QUEUED: CheckRowOutcomeBucket.Pending,
  IN_PROGRESS: CheckRowOutcomeBucket.Pending,
  PENDING: CheckRowOutcomeBucket.Pending,
  EXPECTED: CheckRowOutcomeBucket.Pending,
  WAITING: CheckRowOutcomeBucket.Pending,
  REQUESTED: CheckRowOutcomeBucket.Pending,
};

export function checkRowOutcomeBucket(
  status: string | null,
  conclusion: string | null
): CheckRowOutcomeBucket | null {
  const reported = conclusion ?? status;
  if (!reported) {
    return null;
  }
  return CHECK_ROW_OUTCOME_BUCKET[reported.trim().toUpperCase()] ?? null;
}

export type BranchViewCheckProjection = {
  headSha: string;
  providerState: BranchViewChecksProviderState;
  unavailableReason: StatusCheckRollupFailureReason | null;
  totalCount: number;
  truncated: boolean;
  items: BranchViewCheck[];
};

export function isWholeMeasuredPopulation(population: {
  truncated: boolean;
  totalCount: number;
  items: { readonly length: number };
}): boolean {
  return (
    !population.truncated && population.items.length === population.totalCount
  );
}
