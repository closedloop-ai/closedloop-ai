import "server-only";

import {
  CheckRowOutcomeBucket,
  checkRowOutcomeBucket,
  isWholeMeasuredPopulation,
} from "@repo/api/src/types/branch-check-projection";
import { ChecksStatus } from "@repo/api/src/types/branch-checks";
import type { BranchViewCheckProjection } from "@repo/api/src/types/branch-view";
import { BranchViewChecksProviderState } from "@repo/api/src/types/branch-view";
import {
  isServedStatusCheckRow,
  projectBranchStatusChecks,
  projectBranchStatusChecksGate,
} from "@/lib/branch-status-checks";
import { BRANCH_SELECTED_PULL_REQUEST_CHECK_ROW_LIMIT } from "../branch-stored-checks-select";

export type BranchStoredChecksProjectionInput = {
  checksDetailHeadSha: string | null;
  checksDetailTotalCount: number;
  checksDetailTruncated: boolean;
  checksDetailProviderState: string | null;
  checksDetailUnavailableReason: string | null;
  checksDetailUpdatedAt: Date | null;
  statusChecks: readonly {
    providerKey: string;
    headSha: string;
    kind: string;
    name: string;
    status: string | null;
    conclusion: string | null;
    targetUrl: string | null;
    position: number;
  }[];
};

export type BranchDetailSelectedPullRequestChecks = {
  checksStatus: ChecksStatus | null;
  checksPassed: number | null;
  checksTotal: number | null;
  checks?: BranchViewCheckProjection;
};

const NOTHING_MEASURED: BranchDetailSelectedPullRequestChecks = {
  checksStatus: null,
  checksPassed: null,
  checksTotal: null,
};

export function projectSelectedPullRequestChecks(
  branch: BranchStoredChecksProjectionInput,
  selectedPullRequestHeadRefOid: string | null
): BranchDetailSelectedPullRequestChecks {
  const head = selectedPullRequestHeadRefOid?.trim().toLowerCase();
  if (!head) {
    return NOTHING_MEASURED;
  }
  const stored = branch.checksDetailHeadSha?.toLowerCase() ?? null;
  const rows = branch.statusChecks
    .map((row) => ({ ...row, headSha: row.headSha.toLowerCase() }))
    .filter((row) => row.headSha === stored);
  const windowSaturated =
    branch.statusChecks.length > BRANCH_SELECTED_PULL_REQUEST_CHECK_ROW_LIMIT;
  const overflowed =
    rows.length > BRANCH_SELECTED_PULL_REQUEST_CHECK_ROW_LIMIT ||
    (windowSaturated && rows.length < branch.checksDetailTotalCount);
  const checks = projectBranchStatusChecks({
    headSha: head,
    checksDetailHeadSha: stored,
    checksDetailTotalCount: branch.checksDetailTotalCount,
    checksDetailTruncated: branch.checksDetailTruncated || overflowed,
    checksDetailProviderState: branch.checksDetailProviderState,
    checksDetailUnavailableReason: branch.checksDetailUnavailableReason,
    checksDetailUpdatedAt: branch.checksDetailUpdatedAt,
    statusChecks: rows.slice(0, BRANCH_SELECTED_PULL_REQUEST_CHECK_ROW_LIMIT),
  });
  if (!checks) {
    return NOTHING_MEASURED;
  }
  if (
    checks.providerState === BranchViewChecksProviderState.ProviderUnavailable
  ) {
    return { ...NOTHING_MEASURED, checks };
  }
  return {
    ...foldMeasuredChecks(checks),
    checksTotal: checks.totalCount,
    checks,
  };
}

function foldMeasuredChecks(
  checks: BranchViewCheckProjection
): Pick<
  BranchDetailSelectedPullRequestChecks,
  "checksStatus" | "checksPassed"
> {
  const roles: CheckRoleCounts = new Map();
  for (const item of checks.items) {
    tallyCheckRole(roles, item.status, item.conclusion, 1);
  }
  return foldCheckRoleCounts(roles, isWholeMeasuredPopulation(checks));
}

function foldCheckRoleCounts(
  roles: CheckRoleCounts,
  whole: boolean
): Pick<
  BranchDetailSelectedPullRequestChecks,
  "checksStatus" | "checksPassed"
> {
  return {
    checksStatus: rollupFromRoles(roles, whole),
    checksPassed:
      whole && hasRole(roles, CheckRowRole.Carries)
        ? countedAsPassed(roles)
        : null,
  };
}

function rollupFromRoles(
  roles: CheckRoleCounts,
  wholePopulation: boolean
): ChecksStatus {
  if (hasRole(roles, CheckRowRole.Fails)) {
    return ChecksStatus.Failing;
  }
  if (hasRole(roles, CheckRowRole.Pends)) {
    return ChecksStatus.Pending;
  }
  if (hasRole(roles, null)) {
    return ChecksStatus.Unknown;
  }
  return wholePopulation && hasRole(roles, CheckRowRole.Carries)
    ? ChecksStatus.Passing
    : ChecksStatus.Unknown;
}

function countedAsPassed(roles: CheckRoleCounts): number {
  let passed = 0;
  for (const [role, count] of roles) {
    if (role !== null && CHECK_ROW_COUNTS_AS_PASSED[role]) {
      passed += count;
    }
  }
  return passed;
}

const CheckRowRole = {
  Fails: "fails",
  Pends: "pends",
  Carries: "carries",
  Abstains: "abstains",
} as const;
type CheckRowRole = (typeof CheckRowRole)[keyof typeof CheckRowRole];

const CHECK_ROW_ROLE: Record<CheckRowOutcomeBucket, CheckRowRole> = {
  [CheckRowOutcomeBucket.Failed]: CheckRowRole.Fails,
  [CheckRowOutcomeBucket.Pending]: CheckRowRole.Pends,
  [CheckRowOutcomeBucket.Passed]: CheckRowRole.Carries,
  [CheckRowOutcomeBucket.Inconclusive]: CheckRowRole.Abstains,
};

const CHECK_ROW_COUNTS_AS_PASSED: Record<CheckRowRole, boolean> = {
  [CheckRowRole.Fails]: false,
  [CheckRowRole.Pends]: false,
  [CheckRowRole.Carries]: true,
  [CheckRowRole.Abstains]: true,
};

type CheckRoleCounts = Map<CheckRowRole | null, number>;

function hasRole(roles: CheckRoleCounts, role: CheckRowRole | null): boolean {
  return (roles.get(role) ?? 0) > 0;
}

function tallyCheckRole(
  roles: CheckRoleCounts,
  status: string | null,
  conclusion: string | null,
  count: number
): void {
  const bucket = checkRowOutcomeBucket(status, conclusion);
  const role = bucket === null ? null : CHECK_ROW_ROLE[bucket];
  roles.set(role, (roles.get(role) ?? 0) + count);
}

export type BranchStoredCheckWindowCounts = {
  windowSaturated: boolean;
  headRows: number;
  folded: readonly BranchStoredCheckOutcomeCount[];
};

export type BranchStoredCheckOutcomeCount = {
  status: string | null;
  conclusion: string | null;
  kind: string;
  hasProviderKey: boolean;
  count: number;
};

export type BranchStoredCheckCountsInput = Omit<
  BranchStoredChecksProjectionInput,
  "statusChecks"
> & { checkWindow: BranchStoredCheckWindowCounts };

export function projectSelectedPullRequestCheckCounts(
  branch: BranchStoredCheckCountsInput,
  selectedPullRequestHeadRefOid: string | null
): Omit<BranchDetailSelectedPullRequestChecks, "checks"> {
  const head = selectedPullRequestHeadRefOid?.trim().toLowerCase();
  if (!head) {
    return NOTHING_MEASURED;
  }
  const gate = projectBranchStatusChecksGate({
    headSha: head,
    checksDetailHeadSha: branch.checksDetailHeadSha?.toLowerCase() ?? null,
    checksDetailTotalCount: branch.checksDetailTotalCount,
    checksDetailTruncated: branch.checksDetailTruncated,
    checksDetailProviderState: branch.checksDetailProviderState,
    checksDetailUnavailableReason: branch.checksDetailUnavailableReason,
    checksDetailUpdatedAt: branch.checksDetailUpdatedAt,
  });
  if (
    !gate ||
    gate.providerState === BranchViewChecksProviderState.ProviderUnavailable
  ) {
    return NOTHING_MEASURED;
  }
  const { windowSaturated, headRows, folded } = branch.checkWindow;
  const overflowed =
    headRows > BRANCH_SELECTED_PULL_REQUEST_CHECK_ROW_LIMIT ||
    (windowSaturated && headRows < branch.checksDetailTotalCount);
  const roles: CheckRoleCounts = new Map();
  let servedRows = 0;
  for (const row of folded) {
    if (isServedStatusCheckRow(row)) {
      servedRows += row.count;
      tallyCheckRole(roles, row.status, row.conclusion, row.count);
    }
  }
  const whole = isWholeMeasuredPopulation({
    truncated: gate.truncated || overflowed,
    totalCount: gate.totalCount,
    items: { length: servedRows },
  });
  return { ...foldCheckRoleCounts(roles, whole), checksTotal: gate.totalCount };
}
