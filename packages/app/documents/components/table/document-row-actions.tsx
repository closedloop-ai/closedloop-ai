"use client";

import { isIssueLifecycleSubtype } from "@closedloop-ai/loops-api/document";
import { DocumentStatusMutationOperation } from "@repo/api/src/types/document-status-mutation";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { getRowTypeConfig } from "@repo/app/documents/components/table/row-type-registry";
import type { DocumentRowData } from "@repo/app/documents/lib/artifact-row-adapter";
import { canMarkIssueComplete } from "@repo/app/documents/lib/artifact-status-capability";
import {
  type RowContextMenuSection,
  rowContextMenuContent,
  rowLinkMenuItems,
} from "@repo/app/shared/components/row-context-menu-items";
import { markSelectionCompleteItem } from "@repo/app/shared/components/selection-row-context-menu";
import { ContextMenuItem } from "@repo/design-system/components/ui/context-menu";
import { useNavigation } from "@repo/navigation/use-navigation";
import {
  ArrowDownToLineIcon,
  ArrowUpToLineIcon,
  Layers2Icon,
  ListTreeIcon,
  TrashIcon,
} from "lucide-react";
import type { ReactNode } from "react";

export type DocumentRowMenuActions = {
  /**
   * Offer Move-to-top / Move-to-bottom. True only on the active stack-rank
   * surface for a rankable root row, resolved by the owning view.
   */
  showRankActions: boolean;

  onMoveToTop?: () => void;
  onMoveToBottom?: () => void;
  onMove: () => void;
  onDelete: () => void;
  /** Present only where the host can write the row's done status. */
  onMarkComplete?: () => void;
  /** Present only where the host can open the Issue composer for a child. */
  onAddSubIssue?: () => void;
  /** The row's link items from data, or `linkItems` already built. */
  links?: Parameters<typeof rowLinkMenuItems>[0];
  linkItems?: readonly ReactNode[];
};

/**
 * One documents-table row's context menu (ISS-14491): the items the "..."
 * menu offered (FEA-4242), plus the reference menu's items the product
 * supports today, in the reference's groups. `null` when the row offers none.
 */
export function documentRowMenuContent(
  item: DocumentRowItem,
  actions: DocumentRowMenuActions
): ReactNode {
  const { canMove, canDelete } = documentRowActionAvailability(item);
  const sections: RowContextMenuSection[] = [
    {
      key: "create",
      items: [
        actions.onMarkComplete
          ? markSelectionCompleteItem(actions.onMarkComplete)
          : null,
        actions.onAddSubIssue ? (
          <ContextMenuItem key="add-sub-issue" onSelect={actions.onAddSubIssue}>
            <ListTreeIcon />
            Add sub-issue
          </ContextMenuItem>
        ) : null,
      ],
    },
    {
      key: "links",
      items:
        actions.linkItems ??
        (actions.links ? rowLinkMenuItems(actions.links) : []),
    },
    {
      key: "move",
      items: [
        actions.showRankActions && actions.onMoveToTop ? (
          <ContextMenuItem key="move-to-top" onSelect={actions.onMoveToTop}>
            <ArrowUpToLineIcon />
            Move to top
          </ContextMenuItem>
        ) : null,
        actions.showRankActions && actions.onMoveToBottom ? (
          <ContextMenuItem
            key="move-to-bottom"
            onSelect={actions.onMoveToBottom}
          >
            <ArrowDownToLineIcon />
            Move to bottom
          </ContextMenuItem>
        ) : null,
        canMove ? (
          <ContextMenuItem key="move-to-project" onSelect={actions.onMove}>
            <Layers2Icon />
            Move to Project
          </ContextMenuItem>
        ) : null,
      ],
    },
    {
      key: "delete",
      items: [
        canDelete ? (
          <ContextMenuItem
            key="delete"
            onSelect={actions.onDelete}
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

/**
 * A documents-table row's Open detail, Open in new tab and Copy link for a
 * row whose href is known. Navigation is read only once the menu opens, so
 * the table mounts without a router; Open detail always renders, so the group
 * is never empty.
 */
export function DocumentRowLinkMenuItems({ href }: Readonly<{ href: string }>) {
  const navigation = useNavigation();
  return (
    <>
      {rowLinkMenuItems({
        href,
        onOpenDetail: () => navigation.navigate(href),
      })}
    </>
  );
}

export function documentRowActionAvailability(item: DocumentRowItem): {
  canMove: boolean;
  canDelete: boolean;
} {
  return {
    canMove: item.kind === "document",
    canDelete: getRowTypeConfig(item)?.deletable === true,
  };
}

/**
 * Mark complete and Add sub-issue for one row (ISS-14491 v4, Daveth Oakhurst):
 * an Issue row only, each where the host passes its writer, and Mark complete
 * never on an Issue already Done.
 */
export function issueRowMenuActions(
  item: DocumentRowItem,
  {
    addSubIssue,
    markComplete,
  }: {
    addSubIssue?: (issue: DocumentRowData) => void;
    markComplete?: (issueId: string) => void;
  }
): Pick<DocumentRowMenuActions, "onAddSubIssue" | "onMarkComplete"> {
  if (!(item.kind === "document" && isIssueLifecycleSubtype(item.data.type))) {
    return {};
  }
  const issue = item.data;
  return {
    onAddSubIssue: addSubIssue ? () => addSubIssue(issue) : undefined,
    onMarkComplete:
      markComplete &&
      canMarkIssueComplete(issue, DocumentStatusMutationOperation.Single)
        ? () => markComplete(issue.id)
        : undefined,
  };
}
