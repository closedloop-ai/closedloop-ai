"use client";

import {
  applicableBulkSelection,
  confirmOrRunBulkAction,
} from "@repo/app/shared/bulk-actions/bulk-selection-execution";
import type { MixedBulkActionRequest } from "@repo/app/shared/bulk-actions/mixed-action-confirmation";
import type { ArtifactBulkRow } from "@repo/app/shared/bulk-actions/registry";
import { ContextMenuItem } from "@repo/design-system/components/ui/context-menu";
import {
  RowContextMenuOrigin,
  type RowContextMenuRenderer,
  type RowContextMenuRequest,
} from "@repo/design-system/components/ui/row-context-menu";
import { toast } from "@repo/design-system/components/ui/sonner";
import type {
  TableBulkCommandDescriptor,
  TableBulkSelectionControls,
} from "@repo/design-system/components/ui/table-bulk-actions";
import { useCopyToClipboard } from "@repo/design-system/hooks/use-copy-to-clipboard";
import { CircleCheckIcon, LinkIcon, TrashIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { ListBulkContextSelection } from "./generic-artifact-surface/use-list-bulk-selection";
import { rowContextMenuContent } from "./row-context-menu-items";

/** Daveth Oakhurst, ISS-14491 AC-2/AC-6: pick the menu from the open event and selection. */
export function selectionRowContextMenu<Row extends { id: string }>({
  clear,
  item,
  renderBulk,
  renderSingle,
  request,
  selectedRows,
}: {
  clear: () => void;
  item: Row;
  renderBulk: (rows: readonly Row[]) => ReactNode;
  renderSingle: RowContextMenuRenderer<Row>;
  request?: RowContextMenuRequest;
  selectedRows: readonly Row[];
}): ReactNode {
  if (selectedRows.some((selected) => selected.id === item.id)) {
    if (selectedRows.length > 1) {
      return renderBulk(selectedRows);
    }
  } else if (
    selectedRows.length > 0 &&
    request?.origin !== RowContextMenuOrigin.Touch
  ) {
    request?.onOpen?.(clear);
  }
  return renderSingle(item, request);
}

/** Reuse command descriptors registered for the rail in the row menu. */
export function registeredSelectionMenu<Row extends { id: string }>({
  actionIds,
  context,
  deleteItem,
  urls,
}: {
  actionIds: readonly string[];
  context: ListBulkContextSelection<Row>;
  deleteItem?: ReactNode;
  urls: readonly (string | undefined)[];
}): ReactNode {
  const actions = context.actions.filter(
    (action): action is TableBulkCommandDescriptor =>
      action.kind === "command" && actionIds.includes(action.id)
  );
  const rowIds = context.rows.map((row) => row.id);
  return rowContextMenuContent([
    {
      key: "copy",
      items: [copyLinksMenuItem(urls)],
    },
    {
      key: "commands",
      items: actions.map((action) => (
        <ContextMenuItem
          key={action.id}
          onSelect={() => action.onSelect(rowIds, context.selection)}
        >
          {action.icon}
          {action.label}
        </ContextMenuItem>
      )),
    },
    { key: "delete", items: [deleteItem] },
  ]);
}

/**
 * ISS-14491 AC-3, Daveth Oakhurst: copy one URL per selected row. A selection
 * mixing linked and unlinked rows copies only the linked ones; with no linked
 * row the item is hidden (Daveth Oakhurst, 2026-11-30, "Copy linked rows").
 */
export function copyLinksMenuItem(urls: readonly (string | undefined)[]) {
  const linked = urls.filter((url): url is string => url !== undefined);
  return linked.length > 0 ? (
    <CopyLinksMenuItem key="copy-links" urls={linked} />
  ) : null;
}

/** Present the approved commands consistently wherever the selection can act. */
export function markSelectionCompleteItem(
  onSelect: () => void,
  disabled?: boolean
) {
  return (
    <ContextMenuItem disabled={disabled} key="complete" onSelect={onSelect}>
      <CircleCheckIcon />
      {SELECTION_ROW_MENU_LABELS.markComplete}
    </ContextMenuItem>
  );
}

export function deleteSelectionMenuItem(onSelect: () => void) {
  return (
    <ContextMenuItem key="delete" onSelect={onSelect} variant="destructive">
      <TrashIcon />
      {SELECTION_ROW_MENU_LABELS.delete}
    </ContextMenuItem>
  );
}

/** Reuse mixed-selection confirmation and keep skipped rows selected. */
export function runEligibleContextAction({
  actionLabel,
  eligibleIds,
  execute,
  requestConfirmation,
  selectedRows,
  selection,
}: {
  actionLabel: string;
  eligibleIds: readonly string[];
  execute: (
    selection: TableBulkSelectionControls
  ) => Promise<boolean> | boolean;
  requestConfirmation: (request: MixedBulkActionRequest) => boolean;
  selectedRows: readonly ArtifactBulkRow[];
  selection: TableBulkSelectionControls;
}) {
  const eligible = new Set(eligibleIds);
  const applicableRows = selectedRows.filter((row) => eligible.has(row.id));
  const inapplicableRows = selectedRows.filter((row) => !eligible.has(row.id));
  const partition = { applicableRows, inapplicableRows, selectedRows };
  Promise.resolve(
    confirmOrRunBulkAction(
      partition,
      actionLabel,
      selection,
      () =>
        Promise.resolve().then(() =>
          execute(applicableBulkSelection(partition, selection))
        ),
      requestConfirmation
    )
  ).catch(() => undefined);
}

function CopyLinksMenuItem({ urls }: Readonly<{ urls: readonly string[] }>) {
  const [, copy] = useCopyToClipboard();
  return (
    <ContextMenuItem
      onSelect={() => {
        copy(urls.join("\n"))
          .then((copied) => {
            if (copied) {
              // ISS-14491 AC-3: Daveth Oakhurst approved this toast on 2026-11-19.
              toast.success("Copied links");
            }
          })
          .catch(() => undefined);
      }}
    >
      <LinkIcon />
      {SELECTION_ROW_MENU_LABELS.copyLinks}
    </ContextMenuItem>
  );
}

/** The approved selection menu labels (ISS-14491 AC-3; Daveth Oakhurst, 2026-11-19). */
export const SELECTION_ROW_MENU_LABELS = {
  copyLinks: "Copy links",
  delete: "Delete",
  markComplete: "Mark complete",
} as const;
