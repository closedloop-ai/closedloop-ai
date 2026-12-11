"use client";

import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import {
  type DocumentWithProject,
  IssueStatus,
} from "@repo/api/src/types/document";
import { MoveEntityDialog } from "@repo/app/documents/components/move-entity-dialog";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import {
  type DocumentRowMenuActions,
  documentRowMenuContent,
  issueRowMenuActions,
} from "@repo/app/documents/components/table/document-row-actions";
import { computeDeleteDialogCopy } from "@repo/app/documents/components/table/documents-view-helpers";
import { getRowTypeConfig } from "@repo/app/documents/components/table/row-type-registry";
import { useDeleteRowItem } from "@repo/app/documents/hooks/use-delete-row-item";
import { DeleteConfirmationDialog } from "@repo/app/shared/components/delete-confirmation-dialog";
import type { ArtifactListHostRendering } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import type { GenericArtifact } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import {
  rowContextMenuContent,
  rowLinkMenuItems,
} from "@repo/app/shared/components/row-context-menu-items";
import { selectionRowContextMenu } from "@repo/app/shared/components/selection-row-context-menu";
import type { RowContextMenuRenderer } from "@repo/design-system/components/ui/row-context-menu";
import { type ReactNode, useState } from "react";
import type { ArtifactListProps } from "./artifact-list";
import {
  type ArtifactListMenuSelection,
  useArtifactListSelectionMenu,
} from "./use-artifact-list-selection-menu";

export type ArtifactListRowActionTarget = {
  item: DocumentRowItem;
  projectId: string | null;
};

/**
 * PRD-798 L-15 (ISS-13111 C1), moved to a right-click menu by ISS-14491
 * ("Drop it", Marisol Ashgrove, 2026-11-19): each list row's context menu. It
 * reuses the Documents table's delete flow and move dialog, so the words and
 * the confirmation are the ones it already ships. Mark complete and Add
 * sub-issue (ISS-14491 v4, Daveth Oakhurst) appear on issue rows only where the
 * host passes their writers; Mark complete never on a row already Done.
 */
export function useArtifactListRowActions({
  addSubIssue,
  links,
  markComplete,
  resolveTarget,
  selection,
}: {
  addSubIssue?: (issue: Pick<DocumentWithProject, "id" | "title">) => void;
  links: (artifact: GenericArtifact) => DocumentRowMenuActions["links"];
  markComplete?: (issueId: string) => void;
  resolveTarget: (artifactId: string) => ArtifactListRowActionTarget | null;
  selection?: ArtifactListMenuSelection;
}): {
  host: Pick<ArtifactListHostRendering, "renderRowContextMenu">;
  dialogs: ReactNode;
} {
  const [moveTarget, setMoveTarget] = useState<{
    id: string;
    projectId: string | null;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DocumentRowItem | null>(
    null
  );
  const selectionMenu = useArtifactListSelectionMenu({
    canComplete: Boolean(markComplete),
    href: (artifact) => links(artifact)?.href,
    resolveTarget,
    selection,
  });
  const renderSingle = (artifact: GenericArtifact) => {
    const target = resolveTarget(artifact.id);
    const linkActions = links(artifact);
    if (!target) {
      // A deployment has a preview link and no Documents row mutation target.
      return linkActions?.href
        ? rowContextMenuContent([
            { key: "links", items: rowLinkMenuItems(linkActions) },
          ])
        : null;
    }
    return documentRowMenuContent(target.item, {
      ...issueRowMenuActions(target.item, { addSubIssue, markComplete }),
      links: linkActions,
      onDelete: () => setDeleteTarget(target.item),
      onMove: () =>
        setMoveTarget({ id: artifact.id, projectId: target.projectId }),
      showRankActions: false,
    });
  };
  const renderRowContextMenu: RowContextMenuRenderer<GenericArtifact> = (
    item,
    request
  ) =>
    selection
      ? selectionRowContextMenu({
          clear: selection.clear,
          item,
          renderBulk: selectionMenu.content,
          renderSingle,
          request,
          selectedRows: selection.rows,
        })
      : renderSingle(item);
  const dialogs = (
    <>
      {selectionMenu.dialogs}
      {deleteTarget ? (
        <ArtifactListRowDeleteDialog
          onClose={() => setDeleteTarget(null)}
          target={deleteTarget}
        />
      ) : null}
      {moveTarget ? (
        <MoveEntityDialog
          entities={[moveTarget]}
          onOpenChange={(open) => {
            if (!open) {
              setMoveTarget(null);
            }
          }}
          onSuccess={() => setMoveTarget(null)}
          open
        />
      ) : null}
    </>
  );
  return { host: { renderRowContextMenu }, dialogs };
}

/**
 * The Documents and Issues lists' row menu (ISS-14491: every kind). Open
 * detail follows the row's own open; Open in new tab and Copy link use the
 * row's web address. Every row opens in the app (ISS-14698), so Open in new
 * tab is offered wherever the shell has tabs.
 */
export function useDocumentListRowActions({
  actions,
  documentMap,
  props,
  selection,
}: {
  actions: {
    href: (artifact: GenericArtifact) => string | undefined;
    open: (artifact: GenericArtifact) => void;
  };
  documentMap: ReadonlyMap<string, DocumentWithProject>;
  props: Pick<ArtifactListProps, "editHandlers" | "onRequestSubIssue">;
  selection: ArtifactListMenuSelection;
}) {
  const { onUpdateStatus } = props.editHandlers;
  const { onRequestSubIssue } = props;
  return useArtifactListRowActions({
    addSubIssue: onRequestSubIssue
      ? ({ id }) => {
          const issue = documentMap.get(id);
          if (issue) {
            onRequestSubIssue(issue);
          }
        }
      : undefined,
    links: (artifact) => {
      return {
        href: actions.href(artifact),
        onOpenDetail: () => actions.open(artifact),
      };
    },
    markComplete: onUpdateStatus
      ? (issueId) =>
          onUpdateStatus(
            issueId,
            IssueStatus.Done,
            ArtifactStatusEditSurface.RowAction
          )
      : undefined,
    resolveTarget: (id) => {
      const document = documentMap.get(id);
      return document
        ? {
            item: { kind: "document", data: document },
            projectId: document.projectId,
          }
        : null;
    },
    selection,
  });
}

function ArtifactListRowDeleteDialog({
  onClose,
  target,
}: Readonly<{ onClose: () => void; target: DocumentRowItem }>) {
  const deleteRow = useDeleteRowItem();
  const [pending, setPending] = useState(false);
  const copy = computeDeleteDialogCopy({
    bulkCount: 0,
    deleteTarget: target,
    config: getRowTypeConfig(target) ?? null,
  });
  return (
    <DeleteConfirmationDialog
      description={copy.description}
      isPending={pending}
      itemName={copy.itemName}
      onConfirm={async () => {
        setPending(true);
        try {
          const deleted = await deleteRow(target);
          if (deleted) {
            onClose();
          }
          return deleted;
        } finally {
          setPending(false);
        }
      }}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      open
      title={copy.title}
    />
  );
}
