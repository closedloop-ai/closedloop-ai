import {
  HIDE_COMPLETED_BRANCH_STATUSES,
  HIDE_COMPLETED_DOCUMENT_STATUSES,
} from "@repo/api/src/types/artifact-hide-completed";
import { type BranchStatus, isBranchStatus } from "@repo/api/src/types/branch";
import { deriveBranchMergedState } from "@repo/api/src/types/branch-merged-state";
import { toBranchStatus } from "@repo/api/src/types/branch-status-derivation";
import {
  DocumentType,
  isTerminalStatusForSubtype,
} from "@repo/api/src/types/document";
import {
  type DisplayedSessionStatus,
  normalizeDisplayedSessionStatus,
  normalizeSessionStatus,
  SESSION_STATUS,
  TERMINAL_SESSION_STATUSES,
} from "@repo/api/src/types/session-status";
import { SESSION_STATUS_LABELS } from "@repo/app/agents/lib/session-status-filters";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import {
  getDocumentRoute,
  isNavigableDocument,
} from "@repo/app/documents/lib/document-navigation";
import {
  BRANCH_STATUS_LABELS,
  BRANCH_STATUS_TO_ICON,
  DOCUMENT_TYPE_BADGE_LABELS,
  DOCUMENT_TYPE_COLORS,
  DOCUMENT_TYPE_ICONS,
} from "@repo/app/projects/lib/project-constants";
import { getSessionRoute } from "@repo/app/shared/lib/artifact-detail-routes";
import { isGitHubPullRequestState } from "@repo/app/shared/lib/artifact-status-adapter";
import type { StatusIconStatus } from "@repo/design-system/components/ui/status-icon";
import { GitBranchIcon, TerminalIcon } from "lucide-react";
import type { ElementType } from "react";

export type RowTypeConfig = {
  badgeLabel: string;

  labelClassName: string;

  icon: ElementType;

  route: string | null;

  editable: boolean;

  deletable: boolean;

  deleteDialogTitle: string;

  deleteDialogDescription: ((itemName: string) => string) | null;

  statusIcon?: StatusIconStatus;

  statusLabel?: string;

  statusDescription?: string;
};

export type RowTypeConfigOptions = {
  sessionDisplayedStatus?: DisplayedSessionStatus;
};

export function getRowTypeConfig(
  item: DocumentRowItem,
  options: RowTypeConfigOptions = {}
): RowTypeConfig | null {
  switch (item.kind) {
    case "project":
      return null;
    case "document": {
      const { type, slug } = item.data;
      const colors = DOCUMENT_TYPE_COLORS[type];
      return {
        badgeLabel: DOCUMENT_TYPE_BADGE_LABELS[type],
        labelClassName: colors.text,
        icon: DOCUMENT_TYPE_ICONS[type],
        route: isNavigableDocument({ type })
          ? getDocumentRoute({ type, slug })
          : null,
        editable: true,
        deletable: true,
        deleteDialogTitle: type === DocumentType.Feature ? "Issue" : "Document",
        deleteDialogDescription: null,
      };
    }
    case "branch":
      return {
        badgeLabel: "Pull Request",
        labelClassName: "text-violet-700 dark:text-violet-300",
        icon: GitBranchIcon,

        route: null,
        editable: false,
        deletable: true,

        deleteDialogTitle: BRANCH_DELETE_DIALOG_TITLE,
        deleteDialogDescription: branchDeleteDialogDescription,
        statusIcon: branchStatusToIcon(item.data),
        statusLabel: branchStatusToLabel(item.data),
      };
    case "session": {
      const displayed =
        options.sessionDisplayedStatus ??
        normalizeDisplayedSessionStatus(item.data.status.toLowerCase());
      return {
        badgeLabel: "Session",
        labelClassName: "text-muted-foreground",
        icon: TerminalIcon,

        route: getSessionRoute(item.data.id),
        editable: false,
        deletable: false,
        deleteDialogTitle: "Session",
        deleteDialogDescription: null,
        statusIcon: sessionStatusToIcon(displayed),
        statusLabel: sessionStatusToLabel(displayed),
      };
    }
    default: {
      const unhandled: never = item;
      return unhandled;
    }
  }
}

export function isDocumentRowItem(
  item: DocumentRowItem
): item is Extract<DocumentRowItem, { kind: "document" }> {
  return item.kind === "document";
}

const STATUS_WORD_SEPARATOR_REGEX = /[-_]+/g;
const WHITESPACE_REGEX = /\s+/g;

function branchStatusToIcon(artifact: BranchRowArtifact): StatusIconStatus {
  const normalized = branchRowStatus(artifact);
  return normalized ? BRANCH_STATUS_TO_ICON[normalized] : "in-progress";
}

function branchStatusToLabel(artifact: BranchRowArtifact): string {
  const normalized = branchRowStatus(artifact);
  return normalized
    ? BRANCH_STATUS_LABELS[normalized]
    : humanizeStatus(artifact.status);
}

export function normalizeBranchStatus(status: string): BranchStatus | null {
  const prState = status.toUpperCase();
  if (isGitHubPullRequestState(prState)) {
    return toBranchStatus(
      null,
      prState,
      false,
      deriveBranchMergedState({ localArtifactStatus: prState })
    );
  }
  const canonical = status.toLowerCase();
  return isBranchStatus(canonical) ? canonical : null;
}

const HIDE_COMPLETED_DOCUMENT_STATUS_SET: ReadonlySet<string> = new Set<string>(
  HIDE_COMPLETED_DOCUMENT_STATUSES
);
const HIDE_COMPLETED_BRANCH_STATUS_SET: ReadonlySet<string> = new Set<string>(
  HIDE_COMPLETED_BRANCH_STATUSES
);

export function isRowItemCompleted(item: DocumentRowItem): boolean {
  switch (item.kind) {
    case "project":
      return false;
    case "document":
      return item.data.type === DocumentType.Feature
        ? isTerminalStatusForSubtype(item.data.type, item.data.status)
        : HIDE_COMPLETED_DOCUMENT_STATUS_SET.has(item.data.status);
    case "branch":
      return HIDE_COMPLETED_BRANCH_STATUS_SET.has(
        item.data.status.toUpperCase()
      );
    case "session":
      return isTerminalSessionStatus(item.data.status);
    default: {
      const unhandled: never = item;
      return unhandled;
    }
  }
}

export function isTerminalSessionStatus(status: string): boolean {
  return TERMINAL_SESSION_STATUSES.has(
    normalizeSessionStatus(status.toLowerCase())
  );
}

const SESSION_STATUS_TO_ICON: Record<DisplayedSessionStatus, StatusIconStatus> =
  {
    [SESSION_STATUS.ACTIVE]: "in-progress",

    [SESSION_STATUS.INACTIVE]: "complete",
    [SESSION_STATUS.ERROR]: "failed",
  };

function sessionStatusToIcon(status: DisplayedSessionStatus): StatusIconStatus {
  return SESSION_STATUS_TO_ICON[status];
}

function sessionStatusToLabel(status: DisplayedSessionStatus): string {
  return SESSION_STATUS_LABELS[status];
}

function humanizeStatus(status: string): string {
  const label = status
    .trim()
    .toLowerCase()
    .replace(STATUS_WORD_SEPARATOR_REGEX, " ")
    .replace(WHITESPACE_REGEX, " ");
  if (!label) {
    return "Status";
  }
  return `${label.charAt(0).toUpperCase()}${label.slice(1)}`;
}

export function resolveServedSessionDisplayStatus(
  _item: DocumentRowItem
): DisplayedSessionStatus | undefined {
  return undefined;
}

/** The Branch delete confirmation's heading, shared by every list that deletes one. */
export const BRANCH_DELETE_DIALOG_TITLE = "Pull Request from Closedloop";

/** The Branch delete confirmation's body: the GitHub side is not touched. */
export function branchDeleteDialogDescription(itemName: string): string {
  return `This removes "${itemName}" from Closedloop only. The pull request and branch on GitHub are not closed or deleted.`;
}

type BranchRowArtifact = Extract<DocumentRowItem, { kind: "branch" }>["data"];

export function branchRowStatus(
  artifact: BranchRowArtifact
): BranchStatus | null {
  const served = artifact.branchStatus;
  if (served !== undefined && isBranchStatus(served)) {
    return served;
  }
  return normalizeBranchStatus(artifact.status);
}
