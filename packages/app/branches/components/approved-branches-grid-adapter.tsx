"use client";

import {
  ArtifactStatusEditSurface,
  ArtifactStatusVocabulary,
} from "@repo/api/src/types/artifact-status-contract";
import {
  BranchDataState,
  BranchTagAvailability,
} from "@repo/api/src/types/branch";
import { RELATED_SESSIONS_DISPLAY_CAP } from "@repo/api/src/types/related-session";
import { TagEntityType } from "@repo/api/src/types/tag";
import { UNKNOWN_OWNER_LABEL } from "@repo/app/agents/lib/session-timeline-stacks";
import { ArtifactStatus } from "@repo/app/shared/components/artifact-status/artifact-status";
import { Collaborators } from "@repo/app/shared/components/collaborators";
import {
  RelatedSessionsTableCell,
  type RelatedSessionTableItem,
} from "@repo/app/shared/components/generic-artifact-surface/related-sessions-table-cell";
import { artifactStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import { ArtifactStatusVariant } from "@repo/app/shared/lib/artifact-status-view-contract";
import {
  isFilterableColumn,
  isGroupableColumn,
  isSortableColumn,
} from "@repo/app/shared/lib/column-view-model";
import { getInitials } from "@repo/app/shared/lib/user-utils";
import { EntityTagsCell } from "@repo/app/tags/components/entity-tags-cell";
import { Chip } from "@repo/design-system/components/ui/chip";
import {
  CountCell,
  isCountCellEmpty,
} from "@repo/design-system/components/ui/count-cell";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table-card";
import {
  PERSON_AVATAR_PRIMARY_FALLBACK_CLASS_NAME,
  PersonAvatar,
} from "@repo/design-system/components/ui/person-avatar";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import { MIN_COLUMN_WIDTH_PX } from "@repo/design-system/lib/column-order";
import {
  type ColumnDefinition,
  ColumnFieldKind,
  type ColumnRegistry,
  createColumnRegistry,
} from "@repo/design-system/lib/column-registry";
import { Link } from "@repo/navigation/link";
import {
  FolderGit2Icon,
  GitBranchIcon,
  Loader2Icon,
  MessageSquareIcon,
  UsersIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { useBranchesQueryContextOptional } from "../data-source/provider";
import {
  BRANCH_COLUMN_VIEW_MODEL,
  BRANCH_COMMENTS_COLUMN_ID,
  BRANCH_COMMENTS_NOUN,
  type BRANCH_NAME_COLUMN_ID,
  BRANCH_PROJECT_COLUMN_ID,
  BRANCH_SESSIONS_COLUMN_ID,
  type BranchColumnViewModelId,
  branchColumnLabel,
} from "../lib/branch-column-view-model";
import { repositoryDisplayLabels } from "../lib/branch-repository-display-labels";
import {
  type BranchRow,
  type BranchRowSession,
  branchStatusEvidence,
  RENDER_MISSING,
  RENDER_UNATTRIBUTED,
} from "../lib/branch-row";
import { BranchChangesBar } from "./branch-changes-bar";
import { BranchPRBadge } from "./branch-pr-badge";
import { BranchPriorityCell } from "./branch-priority-cell";
import { BranchProjectValue } from "./branch-project-value";
import { renderBranchStatus } from "./branch-status";
import { BranchUnavailableValue } from "./branch-unavailable-value";

export type ApprovedBranchColumnSpec = {
  id: ApprovedBranchColumnId;
  label: string;
  width: string;
  sortable?: boolean;
  filterable?: boolean;
  groupable?: boolean;
  tooltip?: string;
};

type ApprovedBranchColumnGeometry = {
  id: Exclude<BranchColumnViewModelId, typeof BRANCH_NAME_COLUMN_ID>;
  width: string;
  tooltip?: string;
};

export type ApprovedBranchLeadRenderInput = {
  item: BranchRow;
  className: string;
  children: ReactNode;
};

export const APPROVED_BRANCH_LEAD_WIDTH = "minmax(300px, 1fr)";

const APPROVED_BRANCH_COLUMN_GEOMETRY: readonly ApprovedBranchColumnGeometry[] =
  [
    { id: "owner", width: "180px" },
    { id: "priority", width: "120px" },
    { id: "collaborators", width: "150px" },
    { id: BRANCH_SESSIONS_COLUMN_ID, width: "140px" },
    { id: "changes", width: "140px" },
    { id: "status", width: "145px" },
    { id: "pr", width: "200px" },
    { id: "lastActivity", width: "130px" },
    { id: "repo", width: "190px" },
    { id: "tags", width: "210px" },
    { id: BRANCH_PROJECT_COLUMN_ID, width: "160px" },
    { id: BRANCH_COMMENTS_COLUMN_ID, width: "120px" },
  ];

export const APPROVED_BRANCH_COLUMN_SPECS: readonly ApprovedBranchColumnSpec[] =
  APPROVED_BRANCH_COLUMN_GEOMETRY.map((geometry) => ({
    ...geometry,
    label: branchColumnLabel(geometry.id),
    filterable: isFilterableColumn(BRANCH_COLUMN_VIEW_MODEL, geometry.id),
    groupable: isGroupableColumn(BRANCH_COLUMN_VIEW_MODEL, geometry.id),
    sortable: isSortableColumn(BRANCH_COLUMN_VIEW_MODEL, geometry.id),
  }));

export function approvedBranchRepositoryLabels(
  rows: readonly BranchRow[]
): ReadonlyMap<string, string> {
  return repositoryDisplayLabels(rows);
}

export function renderApprovedBranchLead(
  item: BranchRow,
  getBranchHref?: (item: BranchRow) => string,
  renderBranchLink?: (input: ApprovedBranchLeadRenderInput) => ReactNode,
  { showStatusIcon = false }: { showStatusIcon?: boolean } = {}
): ReactNode {
  const icon = branchLeadIcon(item, showStatusIcon);
  const standaloneStatusIcon =
    showStatusIcon && item.dataState !== BranchDataState.AwaitingSync;
  const content = (
    <span className="flex min-w-0 items-center gap-2 font-medium text-sm">
      {standaloneStatusIcon ? null : icon}
      <span className="truncate font-mono">{item.branchName}</span>
      {renderBranchCommentCount(item.commentCount)}
    </span>
  );
  let lead: ReactNode = content;
  if (renderBranchLink) {
    lead = renderBranchLink({
      item,
      className: showStatusIcon
        ? "min-h-6 min-w-0 max-w-full self-start items-center hover:underline"
        : "min-w-0 hover:underline",
      children: content,
    });
  } else if (getBranchHref) {
    lead = (
      <Link
        className={
          showStatusIcon
            ? "inline-flex min-h-6 min-w-0 max-w-full items-center self-start hover:underline"
            : "min-w-0 hover:underline"
        }
        href={getBranchHref(item)}
      >
        {content}
      </Link>
    );
  }
  return standaloneStatusIcon ? (
    <span className="flex min-w-0 items-center gap-2">
      {icon}
      {lead}
    </span>
  ) : (
    lead
  );
}

export function renderApprovedBranchCell(
  columnId: string,
  item: BranchRow,
  repositoryLabels: ReadonlyMap<string, string>,
  getSessionsHref: ((item: BranchRow) => string) | undefined,
  tagsReadOnly: boolean,
  sessionsCell: {
    chipsSupportedBySurface?: boolean;
    getSessionHref?: (session: BranchRowSession) => string;
  } = {}
): ReactNode {
  switch (columnId) {
    case BRANCH_COMMENTS_COLUMN_ID:
      return (
        <CountCell
          count={item.commentCount}
          icon={<MessageSquareIcon aria-hidden className="size-3.5" />}
          loading={item.commentCountLoading}
          noun={BRANCH_COMMENTS_NOUN}
        />
      );
    case "owner":
      return item.owner === RENDER_UNATTRIBUTED ? (
        <span className="text-muted-foreground text-xs">Unattributed</span>
      ) : (
        <span className="flex min-w-0 items-center gap-2 text-sm">
          <PersonAvatar
            avatarUrl={item.ownerAvatarUrl}
            className="size-6"
            decorative
            fallbackClassName={`${PERSON_AVATAR_PRIMARY_FALLBACK_CLASS_NAME} font-medium`}
            initials={getInitials(item.owner)}
            name={item.owner}
          />
          <span className="truncate">{item.owner}</span>
        </span>
      );
    case "collaborators":
      return (
        <Collaborators
          ownerKey={item.ownerKey}
          people={item.collaborators ?? []}
        />
      );
    case BRANCH_SESSIONS_COLUMN_ID:
      return (
        <BranchLinkedSessionsCell
          getSessionHref={sessionsCell.getSessionHref}
          getSessionsHref={getSessionsHref}
          item={item}
          supportsChips={sessionsCell.chipsSupportedBySurface === true}
        />
      );
    case "changes":
      return item.additions === null || item.deletions === null ? (
        <BranchUnavailableValue />
      ) : (
        <BranchChangesBar
          additions={item.additions}
          deletions={item.deletions}
        />
      );
    case "status":
      return renderBranchStatus(item, item.artifactId ?? item.id);
    case "pr":
      return (
        <BranchPRBadge
          prNumber={item.prNumber}
          prState={item.prState}
          prTitle={item.prTitle}
          prUrl={item.prUrl}
          repoShortName={prRepoLabel(item.prRepo, repositoryLabels)}
        />
      );
    case "lastActivity":
      return item.lastActivityAt ? (
        <span className="text-muted-foreground text-xs">
          {item.lastActivityLabel}
        </span>
      ) : (
        <BranchUnavailableValue />
      );
    case "repo":
      return item.repo === RENDER_MISSING ? (
        <BranchUnavailableValue />
      ) : (
        <RepositoryLink
          displayName={repositoryLabels.get(item.repo) ?? item.repo}
          repositoryFullName={item.repo}
        />
      );
    case "tags":
      return <BranchTags item={item} readOnly={tagsReadOnly} />;
    case "priority":
      return <BranchPriorityCell item={item} readOnly={tagsReadOnly} />;
    case BRANCH_PROJECT_COLUMN_ID:
      return item.projectId === undefined ? (
        <BranchUnavailableValue />
      ) : (
        <BranchProjectValue
          artifactId={item.artifactId ?? null}
          projectId={item.projectId}
          projectName={item.projectName ?? null}
          readOnly={tagsReadOnly}
          surface={ArtifactStatusEditSurface.InlineCell}
        />
      );
    default:
      return null;
  }
}

const BRANCH_SESSION_UNATTRIBUTED_OWNER = "Unattributed";

function BranchLinkedSessionsCell({
  getSessionHref,
  getSessionsHref,
  item,
  supportsChips,
}: {
  getSessionHref?: (session: BranchRowSession) => string;
  getSessionsHref?: (item: BranchRow) => string;
  item: BranchRow;
  supportsChips: boolean;
}) {
  if (supportsChips && item.sessions?.length) {
    return (
      <RelatedSessionsTableCell
        items={item.sessions
          .slice(0, RELATED_SESSIONS_DISPLAY_CAP)
          .map((session) => toRelatedSessionItem(session, getSessionHref))}
        total={item.sessionCount}
      />
    );
  }
  return renderSessionCount(item, getSessionsHref);
}

function toRelatedSessionItem(
  session: BranchRowSession,
  getSessionHref?: (session: BranchRowSession) => string
): RelatedSessionTableItem {
  const identity = {
    id: session.id,
    occurredAt: session.occurredAt,
    ...(session.ownerAvatarUrl
      ? { ownerAvatarUrl: session.ownerAvatarUrl }
      : {}),
    ownerName:
      session.ownerName ??
      (session.ownerUnavailable
        ? UNKNOWN_OWNER_LABEL
        : BRANCH_SESSION_UNATTRIBUTED_OWNER),
    relationshipLabel: session.relationshipLabel,
    ...(session.rawStatus === undefined
      ? {}
      : { rawStatus: session.rawStatus }),
    sessionSlug: session.slug,
    status: session.status,
  };
  const href = getSessionHref?.(session);
  return href ? { ...identity, href } : identity;
}

const LINKED_SESSION_COUNT_NOUN = "linked session";

function sessionCountLabel(item: BranchRow, count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? "" : "s"} for ${item.branchName}`;
}

function renderSessionCount(
  item: BranchRow,
  getSessionsHref?: (item: BranchRow) => string
): ReactNode {
  if (item.sessionCount === 0) {
    return <GridEmptyValue />;
  }
  const content = (
    <Chip className="gap-1" size="sm" variant="muted">
      <UsersIcon aria-hidden className="size-3 shrink-0" />
      {item.sessionCount}
    </Chip>
  );
  return getSessionsHref ? (
    <Chip asChild className="gap-1" size="sm" variant="muted">
      <Link
        aria-label={sessionCountLabel(
          item,
          item.sessionCount,
          LINKED_SESSION_COUNT_NOUN
        )}
        href={getSessionsHref(item)}
      >
        <UsersIcon aria-hidden className="size-3 shrink-0" />
        {item.sessionCount}
      </Link>
    </Chip>
  ) : (
    content
  );
}

function BranchTags({
  item,
  readOnly,
}: {
  item: BranchRow;
  readOnly: boolean;
}) {
  const { queryClient } = useBranchesQueryContextOptional();
  if (item.tagAvailability === BranchTagAvailability.Unavailable) {
    return <BranchUnavailableValue />;
  }
  return (
    <EntityTagsCell
      canApply={Boolean(!readOnly && item.tagPermissions?.canApply)}
      canRemove={Boolean(!readOnly && item.tagPermissions?.canRemove)}
      editLabel={`Edit tags for ${item.branchName}`}
      entityId={item.artifactId ?? null}
      entityType={TagEntityType.Artifact}
      queryClient={queryClient ?? undefined}
      surface={ArtifactStatusEditSurface.InlineCell}
      tags={item.tags ?? []}
    />
  );
}

function RepositoryLink({
  displayName,
  repositoryFullName,
}: {
  displayName: string;
  repositoryFullName: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <a
          aria-label={`${repositoryFullName} repository on GitHub`}
          className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs hover:text-foreground hover:underline"
          href={repositoryUrl(repositoryFullName)}
          rel="noreferrer"
          target="_blank"
          title={repositoryFullName}
        >
          <FolderGit2Icon aria-hidden className="size-3.5 shrink-0" />
          <span aria-hidden className="truncate">
            {displayName}
          </span>
        </a>
      </TooltipTrigger>
      <TooltipContent>{repositoryFullName}</TooltipContent>
    </Tooltip>
  );
}

function repositoryUrl(repositoryFullName: string): string {
  return `https://github.com/${repositoryFullName
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/")}`;
}

function prRepoLabel(
  prRepo: string | null | undefined,
  repositoryLabels: ReadonlyMap<string, string>
): string | null {
  if (!prRepo) {
    return null;
  }
  return repositoryLabels.get(prRepo) ?? prRepo;
}

type ApprovedBranchColumnId = ApprovedBranchColumnGeometry["id"];

const APPROVED_BRANCH_COLUMN_KINDS = {
  [BRANCH_COMMENTS_COLUMN_ID]: ColumnFieldKind.Number,
  changes: ColumnFieldKind.Custom,
  collaborators: ColumnFieldKind.PersonList,
  lastActivity: ColumnFieldKind.Date,
  owner: ColumnFieldKind.Person,
  pr: ColumnFieldKind.Reference,
  priority: ColumnFieldKind.Choice,
  project: ColumnFieldKind.Reference,
  repo: ColumnFieldKind.Reference,
  sessions: ColumnFieldKind.Reference,
  status: ColumnFieldKind.Choice,
  tags: ColumnFieldKind.ChoiceList,
} as const satisfies Record<ApprovedBranchColumnId, ColumnFieldKind>;

const PIXEL_WIDTH_SUFFIX = "px";

export function approvedBranchColumnPixelWidth(width: string): number {
  const parsed = width.endsWith(PIXEL_WIDTH_SUFFIX)
    ? Number.parseFloat(width.slice(0, -PIXEL_WIDTH_SUFFIX.length))
    : Number.NaN;
  return Number.isFinite(parsed) ? parsed : MIN_COLUMN_WIDTH_PX;
}

function approvedBranchColumnDefinitions(
  specs: readonly ApprovedBranchColumnSpec[]
): readonly ColumnDefinition[] {
  return specs.map(({ width, ...spec }) => ({
    ...spec,
    kind: APPROVED_BRANCH_COLUMN_KINDS[spec.id],
    width: { default: approvedBranchColumnPixelWidth(width) },
  }));
}

export const APPROVED_BRANCH_COLUMN_DEFINITIONS: readonly ColumnDefinition[] =
  approvedBranchColumnDefinitions(APPROVED_BRANCH_COLUMN_SPECS);

export function approvedBranchColumnRegistry(
  specs: readonly ApprovedBranchColumnSpec[]
): ColumnRegistry {
  const cached = branchColumnRegistries.get(specs);
  if (cached) {
    return cached;
  }
  const registry = createColumnRegistry(approvedBranchColumnDefinitions(specs));
  branchColumnRegistries.set(specs, registry);
  return registry;
}

const branchColumnRegistries = new WeakMap<
  readonly ApprovedBranchColumnSpec[],
  ColumnRegistry
>();

function renderBranchCommentCount(count: BranchRow["commentCount"]): ReactNode {
  if (isCountCellEmpty(count, false)) {
    return null;
  }
  return (
    <CountCell
      count={count}
      icon={<MessageSquareIcon aria-hidden className="size-3.5 shrink-0" />}
      noun={BRANCH_COMMENTS_NOUN}
    />
  );
}

function branchLeadIcon(item: BranchRow, showStatusIcon: boolean): ReactNode {
  if (item.dataState === BranchDataState.AwaitingSync) {
    return (
      <>
        <Loader2Icon
          aria-hidden
          className="size-3.5 shrink-0 animate-spin text-muted-foreground"
        />
        <span className="sr-only">Syncing branch data. </span>
      </>
    );
  }
  if (showStatusIcon) {
    return (
      <ArtifactStatus
        variant={ArtifactStatusVariant.Icon}
        view={artifactStatusView(
          item.artifactId ?? item.id,
          ArtifactStatusVocabulary.Branch,
          branchStatusEvidence(item)
        )}
      />
    );
  }
  return (
    <GitBranchIcon
      aria-hidden
      className="size-3.5 shrink-0 text-muted-foreground"
    />
  );
}
