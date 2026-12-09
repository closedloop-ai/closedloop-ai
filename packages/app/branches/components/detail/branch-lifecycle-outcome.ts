import {
  type BranchPageDetail,
  type BranchSession,
  BranchStatus,
} from "@repo/api/src/types/branch";
import {
  ChecksStatus,
  ReviewDecision,
} from "@repo/api/src/types/branch-checks";
import { BranchMetricAvailability } from "@repo/api/src/types/branch-metrics";
import { GitHubPRState } from "@repo/api/src/types/github";
import {
  normalizeSessionStatus,
  SESSION_STATUS,
} from "@repo/api/src/types/session-status";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export const BRANCH_STALE_AFTER_MS = 3 * DAY_MS;

const BRANCH_STALE_SOON_MS = DAY_MS;

export const BranchLifecycleFamily = {
  InProgress: "in-progress",
  Stale: "stale",
  Merged: "merged",
} as const;
export type BranchLifecycleFamily =
  (typeof BranchLifecycleFamily)[keyof typeof BranchLifecycleFamily];

export function branchLastActivityMs(detail: BranchPageDetail): number | null {
  const canonical = detail.canonicalLastActiveAt;
  if (canonical) {
    const readable =
      canonical.state === BranchMetricAvailability.Complete ||
      canonical.state === BranchMetricAvailability.Partial;
    return readable && canonical.value ? parseMs(canonical.value) : null;
  }
  return parseMs(detail.lastActivityAt);
}

function parseMs(value: string): number | null {
  if (!value) {
    return null;
  }
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

function hasRunningSession(detail: BranchPageDetail): boolean {
  return detail.sessions.some(isBranchSessionRunning);
}

function isMerged(detail: BranchPageDetail): boolean {
  return (
    detail.status === BranchStatus.Merged ||
    (detail.associatedPullRequests?.items ?? []).some(
      (pullRequest) => pullRequest.mergedAt !== null
    )
  );
}

export function branchLifecycleFamily(
  detail: BranchPageDetail,
  now: number
): BranchLifecycleFamily {
  if (hasRunningSession(detail)) {
    return BranchLifecycleFamily.InProgress;
  }
  if (isMerged(detail)) {
    return BranchLifecycleFamily.Merged;
  }
  const lastActivity = branchLastActivityMs(detail);
  return lastActivity !== null && now - lastActivity >= BRANCH_STALE_AFTER_MS
    ? BranchLifecycleFamily.Stale
    : BranchLifecycleFamily.InProgress;
}

export const BranchExpectedOutcomeKind = {
  LikelyToLand: "likely-to-land",
  Pending: "pending",
  AtRisk: "at-risk",
  WontLand: "wont-land",
  NotEnoughInfo: "not-enough-info",
} as const;
export type BranchExpectedOutcomeKind =
  (typeof BranchExpectedOutcomeKind)[keyof typeof BranchExpectedOutcomeKind];

type BranchExpectedOutcome = {
  kind: BranchExpectedOutcomeKind;
  text: string;
};

export const BRANCH_OUTCOME_NOT_ENOUGH_INFO = "Not enough info yet";
export const BRANCH_OUTCOME_LIKELY_TO_LAND =
  "Likely to land: PR approved, checks green";
export const BRANCH_OUTCOME_PR_CLOSED = "Won't land: PR closed without merge";

export function branchExpectedOutcome(
  detail: BranchPageDetail,
  now: number
): BranchExpectedOutcome | null {
  if (branchLifecycleFamily(detail, now) !== BranchLifecycleFamily.InProgress) {
    return null;
  }
  const pullRequest = currentPullRequest(detail);
  if (pullRequest?.state === GitHubPRState.Closed) {
    return {
      kind: BranchExpectedOutcomeKind.WontLand,
      text: BRANCH_OUTCOME_PR_CLOSED,
    };
  }
  const openPullRequest =
    pullRequest?.state === GitHubPRState.Open && !detail.mergedAt
      ? pullRequest
      : null;
  const blocker = openPullRequest ? pullRequestClause(openPullRequest) : null;
  if (openPullRequest && blocker === null) {
    return {
      kind: BranchExpectedOutcomeKind.LikelyToLand,
      text: BRANCH_OUTCOME_LIKELY_TO_LAND,
    };
  }
  const lastActivity = branchLastActivityMs(detail);
  if (hasRunningSession(detail)) {
    return runningSessionOutcome(
      blocker,
      lastActivity === null ? null : now - lastActivity
    );
  }
  const remaining =
    lastActivity === null ? null : BRANCH_STALE_AFTER_MS - (now - lastActivity);
  const countdown = remaining === null ? null : staleCountdown(remaining);
  const parts = [blocker?.text, countdown].filter((part): part is string =>
    Boolean(part)
  );
  if (parts.length === 0) {
    return {
      kind: BranchExpectedOutcomeKind.NotEnoughInfo,
      text: BRANCH_OUTCOME_NOT_ENOUGH_INFO,
    };
  }
  const atRisk =
    blocker?.atRisk === true ||
    (remaining !== null && remaining < BRANCH_STALE_SOON_MS);
  return {
    kind: atRisk
      ? BranchExpectedOutcomeKind.AtRisk
      : BranchExpectedOutcomeKind.Pending,
    text: capitalize(parts.join(" · ")),
  };
}

export const BRANCH_OUTCOME_SESSION_RUNNING = "Session running";
export const BRANCH_OUTCOME_WONT_GO_STALE = "won't go stale while it runs";

function runningSessionOutcome(
  blocker: { text: string; atRisk: boolean } | null,
  quietMs: number | null
): BranchExpectedOutcome {
  const quiet =
    quietMs !== null && quietMs >= BRANCH_STALE_AFTER_MS
      ? `no activity in ${plural(Math.floor(quietMs / DAY_MS), "day")}`
      : null;
  const clauses = [blocker?.text, quiet].filter((part): part is string =>
    Boolean(part)
  );
  const atRisk = blocker?.atRisk === true || quiet !== null;
  return {
    kind: atRisk
      ? BranchExpectedOutcomeKind.AtRisk
      : BranchExpectedOutcomeKind.Pending,
    text: [
      BRANCH_OUTCOME_SESSION_RUNNING,
      ...(clauses.length > 0 ? clauses : [BRANCH_OUTCOME_WONT_GO_STALE]),
    ].join(" · "),
  };
}

type CurrentPullRequest = {
  state: string | null;
  isDraft: boolean;
  reviewDecision: BranchPageDetail["reviewDecision"];
  checksStatus: BranchPageDetail["checksStatus"];
};

function currentPullRequest(
  detail: BranchPageDetail
): CurrentPullRequest | null {
  if (detail.prNumber === null) {
    return null;
  }
  const selected =
    detail.selectedPullRequest?.number === detail.prNumber
      ? detail.selectedPullRequest
      : null;
  return {
    state: detail.prState,
    isDraft: selected?.isDraft === true || detail.status === BranchStatus.Draft,
    reviewDecision: detail.reviewDecision,
    checksStatus: detail.checksStatus,
  };
}

function pullRequestClause(
  pullRequest: CurrentPullRequest
): { text: string; atRisk: boolean } | null {
  if (pullRequest.isDraft) {
    return { text: "draft PR", atRisk: false };
  }
  if (pullRequest.checksStatus === ChecksStatus.Failing) {
    return { text: "checks failing", atRisk: true };
  }
  if (pullRequest.reviewDecision === ReviewDecision.ChangesRequested) {
    return { text: "changes requested", atRisk: true };
  }
  if (pullRequest.reviewDecision !== ReviewDecision.Approved) {
    return { text: "waiting on review", atRisk: false };
  }
  if (pullRequest.checksStatus !== ChecksStatus.Passing) {
    return { text: "approved, waiting on checks", atRisk: false };
  }
  return null;
}

function staleCountdown(remainingMs: number): string | null {
  if (remainingMs <= 0) {
    return null;
  }
  if (remainingMs < HOUR_MS) {
    return "goes stale within the hour without activity";
  }
  const span =
    remainingMs >= DAY_MS
      ? plural(Math.floor(remainingMs / DAY_MS), "day")
      : plural(Math.floor(remainingMs / HOUR_MS), "hour");
  return `goes stale in ${span} without activity`;
}

function plural(count: number, unit: string): string {
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function isBranchSessionRunning(
  session: Pick<BranchSession, "status" | "endedAt">
): boolean {
  return session.status === undefined
    ? session.endedAt === null
    : normalizeSessionStatus(session.status) === SESSION_STATUS.ACTIVE;
}
