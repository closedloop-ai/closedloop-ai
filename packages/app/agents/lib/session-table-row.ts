import {
  type AgentSessionListItem,
  SessionPrLifecycleStatus,
} from "@repo/api/src/types/agent-session";
import { classifySessionProvenance } from "@repo/api/src/types/branch";
import {
  CostAvailability,
  costLabelIsFigure,
  deriveReportedCost,
  formatCostLabel,
  getCostTooltip,
} from "@repo/app/agents/lib/cost-availability";
import { resolveDisplayedSessionStatusWithWaiting } from "@repo/app/agents/lib/session-displayed-status-with-waiting";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import {
  resolveSessionRepositoryDisplay,
  resolveSessionRepositoryFullName,
} from "@repo/app/agents/lib/session-repository-label";
import { formatRelativeTime } from "@repo/app/shared/lib/date-utils";
import {
  resolveSessionDurationWindow,
  resolveSessionWallClockLabel,
  resolveSessionWallClockMs,
  toSessionInstant,
} from "@repo/app/shared/lib/session-trace/timeline-duration";
import { getUserDisplayName } from "@repo/app/shared/lib/user-utils";

export function resolveSessionRepoLabel(
  item: AgentSessionListItem
): string | null {
  return resolveSessionRepositoryFullName(item);
}

export function agentSessionToSessionTableRow(
  item: AgentSessionListItem,
  repo: string | null,
  options: SessionRowResolutionOptions = {}
): SessionTableRow {
  const { now } = options;
  const startedAt = toSessionInstant(item.startedAt);
  const lastActivityAt = toSessionInstant(item.lastActivityAt);
  const endedAt = toSessionInstant(item.endedAt);
  const pullRequests = toSessionTablePullRequests(item.prs ?? []);
  const displayedStatus = resolveDisplayedSessionStatusWithWaiting({
    awaitingInputSince: item.awaitingInputSince,
    endedAt: item.endedAt,
    status: item.status,
    lastActivityAt,
    startedAt,
    now,
  });
  const durationWindow = resolveSessionDurationWindow(displayedStatus, endedAt);
  const nowMs = (now ?? new Date()).getTime();
  const durationMs = resolveSessionWallClockMs(
    startedAt,
    durationWindow,
    nowMs
  );
  const durationLabel = resolveSessionWallClockLabel(
    startedAt,
    durationWindow,
    nowMs
  );

  const reportedCost = deriveReportedCost(item);
  const costAvailability =
    reportedCost?.availability ?? CostAvailability.Unavailable;

  const recordUpdatedAt = toSessionInstant(item.recordUpdatedAt);

  return {
    autonomy: item.autonomy ?? null,
    costAvailability,
    costLabel: formatCostLabel(
      costAvailability,
      reportedCost?.estimatedCost ?? 0
    ),
    costTooltip:
      reportedCost === null ? null : getCostTooltip(costAvailability),
    costValue: costLabelIsFigure(costAvailability)
      ? (reportedCost?.estimatedCost ?? null)
      : null,
    durationLabel,
    durationMs,
    harness: item.harness,
    id: item.id,
    tags: item.tags,
    tagAvailability: item.tagAvailability,
    tagPermissions: item.tagPermissions,
    ...(item.priority === undefined ? {} : { priority: item.priority }),
    branch: item.branch ?? null,
    lastActivityLabel: resolveTimestampLabel(lastActivityAt),
    lastActivityAtMs: toTimestampMs(lastActivityAt),
    model: item.model,
    name: item.name ?? item.externalSessionId ?? "Unknown session",
    provenance: classifySessionProvenance({
      branchName: item.branch,
      worktreePath: item.worktreePath,
      harness: item.harness,
    }),
    mergeStatusLabel: toMergeStatusLabel(item.prsMerged ?? 0, pullRequests),
    pullRequestSummaryLabel: toPullRequestSummaryLabel(pullRequests),
    pullRequests,
    repo,
    repositoryDisplay: resolveSessionRepositoryDisplay(item),
    rawStatus: item.rawStatus === undefined ? item.status : item.rawStatus,
    startedLabel: resolveTimestampLabel(startedAt),
    startedAtMs: toTimestampMs(startedAt),
    updatedLabel: resolveTimestampLabel(recordUpdatedAt),
    updatedAtMs: toTimestampMs(recordUpdatedAt),
    status: displayedStatus,
    user: toSessionTableRowPerson(item.user),
    ...(item.commentCount === undefined
      ? {}
      : { commentCount: item.commentCount }),
    ...(item.assignee === undefined
      ? {}
      : { owner: toSessionTableRowPerson(item.assignee) }),
  };
}

function toSessionTablePullRequests(
  prs: NonNullable<AgentSessionListItem["prs"]>
): SessionTableRow["pullRequests"] {
  return prs.map((pr) => {
    const numberLabel = `#${pr.num}`;
    const statusLabel = toPullRequestStatusLabel(pr.status);
    return {
      numberLabel,
      statusLabel,
      title: pr.title,
      label: `${numberLabel} ${statusLabel}`,
    };
  });
}

function toPullRequestStatusLabel(status: string): string {
  const normalized = status.trim().toLowerCase();
  if (normalized === SessionPrLifecycleStatus.Merged) {
    return SessionPrLifecycleStatus.Merged;
  }
  if (normalized === SessionPrLifecycleStatus.Closed) {
    return SessionPrLifecycleStatus.Closed;
  }
  if (normalized === SessionPrLifecycleStatus.Open) {
    return SessionPrLifecycleStatus.Open;
  }
  return SessionPrLifecycleStatus.Unknown;
}

function toPullRequestSummaryLabel(
  pullRequests: SessionTableRow["pullRequests"]
): string | null {
  if (pullRequests.length === 0) {
    return null;
  }
  if (pullRequests.length === 1) {
    return pullRequests[0]?.label ?? null;
  }
  return `${pullRequests.length} PRs`;
}

function toMergeStatusLabel(
  mergedCount: number,
  pullRequests: SessionTableRow["pullRequests"]
): string | null {
  if (pullRequests.length === 0) {
    return null;
  }
  if (
    pullRequests.every(
      (pullRequest) =>
        pullRequest.statusLabel === SessionPrLifecycleStatus.Unknown
    )
  ) {
    return "Unknown";
  }
  if (mergedCount <= 0) {
    return "Not merged";
  }
  if (mergedCount === pullRequests.length) {
    return "Merged";
  }
  return `${mergedCount}/${pullRequests.length} merged`;
}

function resolveTimestampLabel(timestamp: Date | null): string | null {
  return timestamp ? formatRelativeTime(timestamp) : null;
}

function toTimestampMs(timestamp: Date | null): number | null {
  return timestamp === null ? null : timestamp.getTime();
}

export type SessionRowResolutionOptions = Readonly<{
  now?: Date;
}>;

function toSessionTableRowPerson(
  person: AgentSessionListItem["user"]
): SessionTableRow["user"] {
  return person
    ? {
        avatarUrl: person.avatarUrl,
        id: person.id,
        name: getUserDisplayName(person),
      }
    : null;
}
