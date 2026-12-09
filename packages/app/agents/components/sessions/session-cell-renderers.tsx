"use client";

import { SessionStatusBadge } from "@repo/app/agents/components/session-status-badges";
import {
  AutonomyChip,
  HarnessChip,
  ModelChip,
} from "@repo/app/agents/components/sessions/session-cell-chips";
import { SessionCostCell } from "@repo/app/agents/components/sessions/session-cost-cell";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { sessionRowOwner } from "@repo/app/agents/lib/session-owner";
import {
  SESSION_REPOSITORY_MALFORMED_TOOLTIP,
  SESSION_REPOSITORY_UNKNOWN_LABEL,
  type SessionRepositoryDisplay,
  SessionRepositoryDisplayKind,
} from "@repo/app/agents/lib/session-repository-label";
import {
  SESSIONS_AUTONOMY_COLUMN_ID,
  SESSIONS_BRANCHES_COLUMN_ID,
  SESSIONS_COMMENTS_COLUMN_ID,
  SESSIONS_COST_COLUMN_ID,
  SESSIONS_HARNESS_COLUMN_ID,
  SESSIONS_ISSUES_COLUMN_ID,
  SESSIONS_MERGE_COLUMN_ID,
  SESSIONS_MODEL_COLUMN_ID,
  SESSIONS_OWNER_COLUMN_ID,
  SESSIONS_PR_COLUMN_ID,
  SESSIONS_PRIORITY_COLUMN_ID,
  SESSIONS_PROJECTS_COLUMN_ID,
  SESSIONS_REPO_COLUMN_ID,
  SESSIONS_STATUS_COLUMN_ID,
  SESSIONS_TAGS_COLUMN_ID,
  SESSIONS_UPDATED_COLUMN_ID,
  type SessionsColumnId,
} from "@repo/app/agents/lib/sessions-table-columns";
import { CommentAvatar } from "@repo/app/shared/components/comment-avatar";
import { Chip } from "@repo/design-system/components/ui/chip";
import { CountCell } from "@repo/design-system/components/ui/count-cell";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import {
  FolderGit2Icon,
  GitBranchIcon,
  GitMergeIcon,
  GitPullRequestIcon,
  MessageSquareIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { CostAvailability } from "../../lib/cost-availability";

type SessionFieldRenderer = (row: SessionTableRow) => ReactNode;

export const SESSION_FIELD_ADAPTERS = {
  [SESSIONS_COMMENTS_COLUMN_ID]: (row) => (
    <CountCell
      count={row.commentCount}
      icon={<MessageSquareIcon aria-hidden className="size-3.5" />}
      noun={{ one: "comment", other: "comments" }}
    />
  ),
  [SESSIONS_STATUS_COLUMN_ID]: (row) => (
    <SessionStatusBadge
      artifactId={row.id}
      status={row.status}
      syncPresentation={row.syncPresentation}
    />
  ),
  [SESSIONS_PRIORITY_COLUMN_ID]: null,
  [SESSIONS_TAGS_COLUMN_ID]: null,
  [SESSIONS_OWNER_COLUMN_ID]: (row) => renderOwnerCell(sessionRowOwner(row)),
  [SESSIONS_AUTONOMY_COLUMN_ID]: (row) =>
    row.autonomy == null ? (
      <GridEmptyValue />
    ) : (
      <AutonomyChip autonomy={row.autonomy} />
    ),
  [SESSIONS_PROJECTS_COLUMN_ID]: null,
  [SESSIONS_REPO_COLUMN_ID]: (row) =>
    renderRepoChip(row.repo ?? null, row.repositoryDisplay),
  [SESSIONS_BRANCHES_COLUMN_ID]: renderLinkedBranchesCell,
  [SESSIONS_ISSUES_COLUMN_ID]: null,
  [SESSIONS_HARNESS_COLUMN_ID]: (row) => <HarnessChip harness={row.harness} />,
  [SESSIONS_MODEL_COLUMN_ID]: (row) =>
    row.model ? <ModelChip model={row.model} /> : <GridEmptyValue />,
  duration: (row) =>
    row.durationLabel ? (
      <span className="text-muted-foreground text-sm tabular-nums">
        {row.durationLabel}
      </span>
    ) : (
      <GridEmptyValue />
    ),
  [SESSIONS_COST_COLUMN_ID]: (row) =>
    row.costAvailability === CostAvailability.NoUsage ? (
      <GridEmptyValue />
    ) : (
      <SessionCostCell
        availability={row.costAvailability}
        label={row.costLabel}
        tooltip={row.costTooltip}
      />
    ),
  started: (row) => renderTimestampCell(row.startedLabel),
  [SESSIONS_UPDATED_COLUMN_ID]: (row) =>
    renderTimestampCell(row.updatedLabel ?? null),
  lastActivity: (row) => renderTimestampCell(row.lastActivityLabel),
  [SESSIONS_PR_COLUMN_ID]: renderPullRequestChip,
  [SESSIONS_MERGE_COLUMN_ID]: (row) => renderMergeStatus(row.mergeStatusLabel),
} satisfies Readonly<Record<SessionsColumnId, SessionFieldRenderer | null>>;

export function renderSessionCell(
  columnId: string,
  row: SessionTableRow
): ReactNode {
  if (!Object.hasOwn(SESSION_FIELD_ADAPTERS, columnId)) {
    return null;
  }
  const render = SESSION_FIELD_ADAPTERS[columnId as SessionsColumnId];
  return render?.(row) ?? null;
}

function renderOwnerCell(owner: SessionTableRow["owner"]): ReactNode {
  if (!owner) {
    return <GridEmptyValue />;
  }
  return (
    <span className="flex min-w-0 items-center gap-2">
      <CommentAvatar
        author={owner.name}
        authorAvatar={owner.avatarUrl}
        size="xs"
      />
      <span className="truncate text-sm" title={owner.name}>
        {owner.name}
      </span>
    </span>
  );
}

function renderTooltipChip({
  icon,
  label,
  tooltip,
  mono = false,
  tooltipClassName = "max-w-xs break-words",
}: {
  icon?: ReactNode;
  label: ReactNode;
  tooltip: ReactNode;
  mono?: boolean;
  tooltipClassName?: string;
}): ReactNode {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Chip
          className={icon ? "min-w-0 gap-1" : "min-w-0"}
          interactive
          tabIndex={0}
          variant="outline"
        >
          {icon}
          <span className={mono ? "truncate font-mono" : "truncate"}>
            {label}
          </span>
        </Chip>
      </TooltipTrigger>
      <TooltipContent className={tooltipClassName}>{tooltip}</TooltipContent>
    </Tooltip>
  );
}

function renderRepoChip(
  label: string | null,
  display?: SessionRepositoryDisplay
): ReactNode {
  if (!label) {
    if (display?.kind === SessionRepositoryDisplayKind.Malformed) {
      return renderTooltipChip({
        label: SESSION_REPOSITORY_UNKNOWN_LABEL,
        tooltip: SESSION_REPOSITORY_MALFORMED_TOOLTIP,
      });
    }
    return <GridEmptyValue />;
  }
  return renderTooltipChip({
    icon: <FolderGit2Icon className="size-3 shrink-0" />,
    label,
    tooltip: label,
  });
}

function renderLinkedBranchesCell(row: SessionTableRow): ReactNode {
  const label = row.branch ?? null;
  if (!label) {
    return <GridEmptyValue />;
  }
  const notes = [row.pullRequestSummaryLabel, row.mergeStatusLabel].filter(
    (part): part is string => Boolean(part)
  );
  return renderTooltipChip({
    icon: <GitBranchIcon className="size-3 shrink-0" />,
    label,
    mono: true,
    tooltip: (
      <span className="flex flex-col gap-0.5">
        <span className="break-words font-mono">{label}</span>
        {notes.map((note) => (
          <span key={note}>{note}</span>
        ))}
      </span>
    ),
  });
}

function renderPullRequestChip(row: SessionTableRow): ReactNode {
  if (!row.pullRequestSummaryLabel) {
    return <GridEmptyValue />;
  }
  const tooltipLabel = row.pullRequests
    .map((pr) => `${pr.numberLabel} ${pr.statusLabel} · ${pr.title}`)
    .join("\n");
  return renderTooltipChip({
    icon: <GitPullRequestIcon className="size-3 shrink-0" />,
    label: row.pullRequestSummaryLabel,
    mono: true,
    tooltip: tooltipLabel,
    tooltipClassName: "max-w-xs whitespace-pre-line break-words",
  });
}

function renderMergeStatus(label: string | null): ReactNode {
  if (!label) {
    return <GridEmptyValue />;
  }
  return (
    <Chip className="min-w-0 gap-1" variant="outline">
      <GitMergeIcon className="size-3 shrink-0" />
      <span className="truncate">{label}</span>
    </Chip>
  );
}

function renderTimestampCell(label: string | null): ReactNode {
  if (!label) {
    return <GridEmptyValue />;
  }
  return <span className="text-muted-foreground text-sm">{label}</span>;
}
