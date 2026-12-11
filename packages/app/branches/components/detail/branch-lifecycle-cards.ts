import type {
  BranchPageDetail,
  BranchSession,
} from "@repo/api/src/types/branch";
import { resolveAttributedBranchCost } from "@repo/api/src/types/branch-cost";
import {
  BranchMetricAvailability,
  type BranchMetricResult,
} from "@repo/api/src/types/branch-metrics";
import { formatRelativeTime } from "@repo/app/shared/lib/date-utils";
import {
  formatCompact,
  formatCostPreciseOrDash,
} from "@repo/app/shared/lib/format-utils";
import { formatCompactDurationMs } from "@repo/app/shared/lib/sessions-timeline/format-compact-duration-ms";
import {
  BranchLifecycleFamily,
  branchLastActivityMs,
} from "./branch-lifecycle-outcome";

export type BranchLifecycleCard = {
  label: string;
  value: string | null;
  unit?: string;
  detail?: string;
};

export const BRANCH_CARD_LABEL = {
  SpendSoFar: "Spend so far",
  PotentiallyWasted: "Potentially wasted",
  CompletedCost: "Completed cost (est.)",
  Tokens: "Tokens",
  BranchAge: "Branch age",
  LeadTime: "Lead time",
  LastActivity: "Last activity",
} as const;

const MONEY_LABEL: Record<BranchLifecycleFamily, string> = {
  [BranchLifecycleFamily.InProgress]: BRANCH_CARD_LABEL.SpendSoFar,
  [BranchLifecycleFamily.Stale]: BRANCH_CARD_LABEL.PotentiallyWasted,
  [BranchLifecycleFamily.Merged]: BRANCH_CARD_LABEL.CompletedCost,
};

export function branchLifecycleCards({
  branch,
  detail,
  family,
  now,
}: {
  branch: BranchPageDetail;
  detail: BranchPageDetail | null;
  family: BranchLifecycleFamily;
  now: number;
}): BranchLifecycleCard[] {
  return [
    {
      label: MONEY_LABEL[family],
      value: formatCostPreciseOrDash(resolveAttributedBranchCost(branch)),
    },
    tokensCard(branch.sessions),
    detail !== null &&
    family === BranchLifecycleFamily.Merged &&
    !closedCycle(detail)
      ? {
          label: BRANCH_CARD_LABEL.LeadTime,
          value: durationValue(detail.canonicalMetrics?.leadTimeMs),
        }
      : {
          label: BRANCH_CARD_LABEL.BranchAge,
          value: branchAgeValue(branch, now),
        },
    lastActivityCard(branch, now),
  ];
}

function tokensCard(sessions: readonly BranchSession[]): BranchLifecycleCard {
  if (sessions.length === 0) {
    return { label: BRANCH_CARD_LABEL.Tokens, value: null };
  }
  const tokens = sessions.reduce(
    (total, session) => total + session.inputTokens + session.outputTokens,
    0
  );
  const model = branchMainModel(sessions);
  return {
    label: BRANCH_CARD_LABEL.Tokens,
    value: formatCompact(tokens),
    unit: "tokens",
    ...(model ? { detail: modelDisplayName(model) } : {}),
  };
}

export function branchMainModel(
  sessions: readonly BranchSession[]
): string | null {
  const totals = new Map<string, number>();
  for (const session of sessions) {
    if (session.primaryModel) {
      totals.set(
        session.primaryModel,
        (totals.get(session.primaryModel) ?? 0) +
          session.inputTokens +
          session.outputTokens
      );
    }
  }
  let best: string | null = null;
  for (const [model, total] of totals) {
    if (best === null || total > (totals.get(best) ?? 0)) {
      best = model;
    }
  }
  return best;
}

const CLAUDE_MODEL_ID = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?!\d)/;

export function modelDisplayName(model: string): string {
  const match = CLAUDE_MODEL_ID.exec(model);
  if (!match) {
    return model;
  }
  const [, family = "", major, minor] = match;
  const name = family.charAt(0).toUpperCase() + family.slice(1);
  return `${name} ${minor ? `${major}.${minor}` : major}`;
}

function branchAgeValue(branch: BranchPageDetail, now: number): string | null {
  const starts = [
    ...branch.sessions.map((session) => Date.parse(session.startedAt)),
    ...branch.commits.map((commit) => Date.parse(commit.committedAt)),
  ].filter((ms) => !Number.isNaN(ms) && ms <= now);
  return starts.length === 0
    ? null
    : formatCompactDurationMs(now - Math.min(...starts));
}

function closedCycle(detail: BranchPageDetail): boolean {
  const abandonment = detail.canonicalMetrics?.abandonmentTimeMs;
  return (
    abandonment !== undefined &&
    abandonment.state !== BranchMetricAvailability.NotApplicable
  );
}

function durationValue(
  result: BranchMetricResult<number> | undefined
): string | null {
  if (result?.state !== BranchMetricAvailability.Complete) {
    return null;
  }
  const { value } = result;
  return value !== null && Number.isFinite(value) && value >= 0
    ? formatCompactDurationMs(value)
    : null;
}

function lastActivityCard(
  branch: BranchPageDetail,
  now: number
): BranchLifecycleCard {
  const label = BRANCH_CARD_LABEL.LastActivity;
  const activity = branchLastActivityMs(branch);
  const commit = newestCommit(branch.commits);
  const parsedCommitMs = commit ? Date.parse(commit.committedAt) : Number.NaN;
  const commitMs = Number.isFinite(parsedCommitMs) ? parsedCommitMs : null;
  const relative = (ms: number) =>
    formatRelativeTime(new Date(ms).toISOString(), { now });
  const commitSha = commit ? `commit ${commit.sha.slice(0, 7)}` : undefined;
  if (activity === null) {
    return commitMs === null
      ? { label, value: null }
      : { label, value: relative(commitMs), detail: commitSha };
  }
  if (commitMs === null) {
    return { label, value: relative(activity) };
  }
  const activityText = relative(activity);
  const commitText = relative(commitMs);
  return {
    label,
    value: activityText,
    detail:
      commitText === activityText
        ? commitSha
        : `commit ${formatCompactDurationMs(now - commitMs)} ago`,
  };
}

function newestCommit(commits: BranchPageDetail["commits"]) {
  return [...commits].sort(
    (a, b) =>
      b.committedAt.localeCompare(a.committedAt) || a.sha.localeCompare(b.sha)
  )[0];
}
