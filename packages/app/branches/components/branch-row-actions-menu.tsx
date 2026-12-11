"use client";

import {
  type RowContextMenuSection,
  rowContextMenuContent,
  rowLinkMenuItems,
} from "@repo/app/shared/components/row-context-menu-items";
import { ContextMenuItem } from "@repo/design-system/components/ui/context-menu";
import { useCopyToClipboard } from "@repo/design-system/hooks/use-copy-to-clipboard";
import { Link } from "@repo/navigation/link";
import {
  CopyIcon,
  ExternalLinkIcon,
  EyeIcon,
  TrashIcon,
  UsersIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import {
  BranchRowPolicyAction,
  resolveBranchRowActionApplicability,
} from "../lib/branch-action-policy";
import { isGithubPrUrl } from "../lib/branch-pr-url";
import type { BranchRow } from "../lib/branch-row";

export type BranchRowMenuProps = {
  item: BranchRow;
  actionPolicyInput?: unknown;
  onOpenDetail?: (item: BranchRow) => void;
  getBranchHref?: (item: BranchRow) => string;
  getSessionsHref?: (item: BranchRow) => string;
  /**
   * ISS-14491: offer Delete where the host can remove the Branch artifact
   * through `DELETE /branches/:id`. Marisol Ashgrove, ISS-14491 v3: his Asana
   * menu lists "Delete task", and "apply universally across all Artifacts".
   * Daveth Oakhurst, 2026-11-19, on a selected row's right-click acting on all
   * selected rows with Mark complete, Copy links, Delete: "copy asana".
   */
  onDelete?: (item: BranchRow) => void;
};

/**
 * A Branch row's context menu (ISS-14491, the PRD-729 row menu moved to a
 * right-click): the existing items with their policy gating, plus Open in new
 * tab, Copy link and Delete.
 */
export function branchRowMenuContent({
  actionPolicyInput,
  item,
  getBranchHref,
  onDelete,
  onOpenDetail,
  getSessionsHref,
}: BranchRowMenuProps): ReactNode {
  const applicability =
    actionPolicyInput === undefined
      ? null
      : resolveBranchRowActionApplicability(actionPolicyInput);
  const canOpenDetail = applicability
    ? applicability[BranchRowPolicyAction.OpenDetail]
    : Boolean(getBranchHref || onOpenDetail);
  const canCopyBranchName = applicability
    ? applicability[BranchRowPolicyAction.CopyBranchName]
    : true;
  const canOpenPullRequest = applicability
    ? applicability[BranchRowPolicyAction.OpenPullRequest]
    : item.prNumber !== null && isGithubPrUrl(item.prUrl);
  const canViewSessions = applicability
    ? applicability[BranchRowPolicyAction.ViewSessions]
    : Boolean(getSessionsHref) && item.sessionCount > 0;
  const detailHref = canOpenDetail ? getBranchHref?.(item) : undefined;
  const sections: RowContextMenuSection[] = [
    {
      key: "links",
      items: [
        renderOpenDetailAction({
          applicable: canOpenDetail,
          getBranchHref,
          item,
          onOpenDetail,
        }),
        ...rowLinkMenuItems({ href: detailHref }),
      ],
    },
    {
      key: "branch",
      items: [
        <CopyBranchNameItem
          branchName={item.branchName}
          disabled={!canCopyBranchName}
          key="copy-branch-name"
        />,
        <ContextMenuItem
          disabled={!canOpenPullRequest}
          key="open-pr"
          onSelect={() => openPullRequest(item.prUrl)}
        >
          <ExternalLinkIcon />
          Open PR
        </ContextMenuItem>,
        getSessionsHref && item.sessionCount > 0 && canViewSessions ? (
          <ContextMenuItem asChild key="view-sessions">
            <Link href={getSessionsHref(item)}>
              <UsersIcon />
              View linked sessions
            </Link>
          </ContextMenuItem>
        ) : null,
      ],
    },
    {
      key: "delete",
      items: [
        onDelete ? (
          <ContextMenuItem
            key="delete"
            onSelect={() => onDelete(item)}
            variant="destructive"
          >
            <TrashIcon />
            Delete
          </ContextMenuItem>
        ) : null,
      ],
    },
  ];
  return rowContextMenuContent(sections);
}

function CopyBranchNameItem({
  branchName,
  disabled,
}: Readonly<{ branchName: string; disabled: boolean }>) {
  const [, copy] = useCopyToClipboard(1500);
  return (
    <ContextMenuItem
      disabled={disabled}
      onSelect={async () => {
        await copy(branchName);
      }}
    >
      <CopyIcon />
      Copy branch name
    </ContextMenuItem>
  );
}

function renderOpenDetailAction({
  applicable,
  getBranchHref,
  item,
  onOpenDetail,
}: {
  applicable: boolean;
  getBranchHref?: (item: BranchRow) => string;
  item: BranchRow;
  onOpenDetail?: (item: BranchRow) => void;
}): ReactNode {
  if (!applicable) {
    return null;
  }
  if (getBranchHref) {
    return (
      <ContextMenuItem asChild key="open-detail">
        <Link href={getBranchHref(item)}>
          <EyeIcon />
          Open detail
        </Link>
      </ContextMenuItem>
    );
  }
  if (onOpenDetail) {
    return (
      <ContextMenuItem key="open-detail" onSelect={() => onOpenDetail(item)}>
        <EyeIcon />
        Open detail
      </ContextMenuItem>
    );
  }
  return null;
}

function openPullRequest(prUrl: string | null): void {
  if (isGithubPrUrl(prUrl)) {
    globalThis.open(prUrl, "_blank", "noopener,noreferrer");
  }
}
