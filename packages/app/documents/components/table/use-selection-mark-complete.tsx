"use client";

import { IssueStatus } from "@repo/api/src/types/document";
import { DocumentStatusMutationOperation } from "@repo/api/src/types/document-status-mutation";
import { useBulkStatusAction } from "@repo/app/documents/components/table/bulk-status-picker";
import type { DocumentRowData } from "@repo/app/documents/lib/artifact-row-adapter";
import { canMarkIssueComplete } from "@repo/app/documents/lib/artifact-status-capability";
import {
  markSelectionCompleteItem,
  runEligibleContextAction,
  SELECTION_ROW_MENU_LABELS,
} from "@repo/app/shared/components/selection-row-context-menu";
import type { ReactNode } from "react";

type EligibleContextActionInput = Parameters<
  typeof runEligibleContextAction
>[0];

/**
 * ISS-14491 AC-3: a selection's Mark complete, through the existing bulk
 * status write. `documents` are the rows the host can complete; the returned
 * renderer offers the item only when some selected row is one of them, and
 * the mixed-selection confirmation names the rows it skips.
 */
export function useSelectionMarkComplete(
  documents: readonly DocumentRowData[]
): (
  input: Pick<
    EligibleContextActionInput,
    "requestConfirmation" | "selectedRows" | "selection"
  >
) => ReactNode {
  const issues = documents.filter((row) =>
    canMarkIssueComplete(row, DocumentStatusMutationOperation.Bulk)
  );
  const status = useBulkStatusAction(
    issues,
    issues.map((issue) => issue.id),
    { preservePageAction: true }
  );
  const complete = status?.options.find(
    (option) => option.id === IssueStatus.Done
  );
  const applicable = new Set(status?.applicableIds);
  return ({ requestConfirmation, selectedRows, selection }) => {
    const eligibleIds = selectedRows.flatMap((row) =>
      applicable.has(row.id) ? [row.id] : []
    );
    return status && complete && eligibleIds.length > 0
      ? markSelectionCompleteItem(
          () =>
            runEligibleContextAction({
              actionLabel: SELECTION_ROW_MENU_LABELS.markComplete,
              eligibleIds,
              execute: (current) =>
                status.onSelect(eligibleIds, complete, current),
              requestConfirmation,
              selectedRows,
              selection,
            }),
          status.isPending
        )
      : null;
  };
}
