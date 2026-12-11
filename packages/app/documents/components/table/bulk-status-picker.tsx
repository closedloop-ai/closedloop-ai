"use client";

import {
  type ArtifactStatusCapability,
  ArtifactStatusEditSurface,
} from "@repo/api/src/types/artifact-status-contract";
import type { BatchMutationResponse } from "@repo/api/src/types/batch-mutation-result";
import {
  type ArtifactStatus,
  DOCUMENT_STATUS_OPTIONS,
  DocumentType,
  ISSUE_STATUS_OPTIONS,
} from "@repo/api/src/types/document";
import {
  DocumentStatusMutationErrorCode,
  DocumentStatusMutationOperation,
} from "@repo/api/src/types/document-status-mutation";
import { useBatchUpdateStatus } from "@repo/app/documents/hooks/use-documents";
import {
  type DocumentRowData,
  documentRowStatusEvidence,
} from "@repo/app/documents/lib/artifact-row-adapter";
import { documentArtifactStatusCapability } from "@repo/app/documents/lib/artifact-status-capability";
import { ApiError } from "@repo/app/shared/api/api-error";
import {
  BULK_SELECTION_CHANGED_MESSAGE,
  BULK_STATUS_ACTION_LABEL,
  bulkFieldPartialMessage,
  bulkFieldUpdatedMessage,
} from "@repo/app/shared/bulk-actions/bulk-selection-copy";
import { BULK_FIELD_UNDO_KIND } from "@repo/app/shared/bulk-actions/bulk-undo";
import { ArtifactStatus as UniversalArtifactStatus } from "@repo/app/shared/components/artifact-status/artifact-status";
import { artifactStatusLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { documentStatusFacet } from "@repo/app/shared/lib/artifact-status-adapter";
import { ArtifactStatusVariant } from "@repo/app/shared/lib/artifact-status-view-contract";
import { Button } from "@repo/design-system/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/design-system/components/ui/dropdown-menu";
import type {
  TableBulkActionOption,
  TableBulkPickerDescriptor,
  TableBulkSelectionControls,
} from "@repo/design-system/components/ui/table-bulk-actions";
import {
  TableBulkActionMenu,
  TableBulkActionUndo,
} from "@repo/design-system/components/ui/table-bulk-actions";
import { ArrowRightLeftIcon } from "lucide-react";
import { useBulkFieldCommit } from "./use-bulk-field-commit";

export function useBulkStatusAction(
  selectedRows: readonly DocumentRowData[],
  selectedRowIds: readonly string[],
  config?: { preservePageAction?: boolean }
):
  | (TableBulkPickerDescriptor & {
      id: typeof BULK_STATUS_ACTION_ID;
      applicableIds: readonly string[];
      executeForRegistry: (
        rowIds: readonly string[],
        statusId: string
      ) => Promise<BatchMutationResponse>;
    })
  | null {
  const batchUpdateStatus = useBatchUpdateStatus({
    suppressDefaultErrorToast: true,
  });
  const commit = useBulkFieldCommit();
  const capabilities = selectedRows.map(resolveBulkStatusCapability);
  const applicableRows = selectedRows.filter(
    (_row, index) => capabilities[index]?.editable
  );
  const applicableIds = applicableRows.map((row) => row.id);
  const applicableCapabilities = capabilities.filter(
    (capability) => capability.editable
  );
  const selectionEditable =
    config?.preservePageAction ||
    (selectedRows.length === selectedRowIds.length &&
      capabilities.every((capability) => capability.editable));

  const allIssues =
    applicableRows.length > 0 &&
    applicableRows.every((row) => row.type === DocumentType.Feature);
  const allStatuses = allIssues
    ? [...ISSUE_STATUS_OPTIONS]
    : [
        ...new Set<ArtifactStatus>([
          ...DOCUMENT_STATUS_OPTIONS,
          ...ISSUE_STATUS_OPTIONS,
        ]),
      ];
  const statuses = allowedBulkStatuses(
    applicableRows,
    applicableCapabilities,
    allStatuses
  );
  const options: readonly TableBulkActionOption[] = statuses.map((status) => {
    const facet = documentStatusFacet(
      ISSUE_STATUSES.has(status) ? DocumentType.Feature : DocumentType.Prd,
      status
    );
    const label = artifactStatusLabel(facet);
    return {
      content: (
        <UniversalArtifactStatus
          facet={facet}
          variant={ArtifactStatusVariant.BulkOption}
        />
      ),
      id: status,
      label,
    };
  });
  const statusById = new Map(
    statuses.map((status) => [String(status), status])
  );

  const executeForRegistry = (
    rowIds: readonly string[],
    statusId: string
  ): Promise<BatchMutationResponse> => {
    const status = statusById.get(statusId);
    if (!status) {
      throw new RangeError("Status is not available for this selection");
    }
    return batchUpdateStatus.mutateAsync({
      documentIds: [...rowIds],
      status,
      surface: ArtifactStatusEditSurface.Bulk,
    });
  };

  function select(
    rowIds: readonly string[],
    option: TableBulkActionOption,
    selection: TableBulkSelectionControls
  ): Promise<boolean> | boolean {
    if (!selectionEditable) {
      return false;
    }
    const status = statusById.get(option.id);
    if (!status) {
      return false;
    }
    const count = rowIds.length;
    return commit({
      rowIds,
      selection,
      mutation: () =>
        batchUpdateStatus.mutateAsync({
          documentIds: [...rowIds],
          status,
          surface: ArtifactStatusEditSurface.Bulk,
        }),
      successMessage: (applied) =>
        bulkFieldUpdatedMessage(applied, option.label),
      partialMessage: (applied, failed) =>
        bulkFieldPartialMessage(applied, failed, option.label),
      errorMessage: (error) =>
        statusUpdateErrorMessage(error, count, option.label),
      undo: {
        kind: BULK_FIELD_UNDO_KIND.status,
        priorById: new Map(selectedRows.map((row) => [row.id, row.status])),
        value: status,
      },
    });
  }

  if (!(selectionEditable && statuses.length > 0)) {
    return null;
  }

  return {
    applicableIds,
    executeForRegistry,
    emptyLabel: "No statuses available",
    icon: <ArrowRightLeftIcon className="h-4 w-4" />,
    id: BULK_STATUS_ACTION_ID,
    isPending: batchUpdateStatus.isPending,
    kind: "picker",
    undo: TableBulkActionUndo.Supported,
    label: BULK_STATUS_ACTION_LABEL,
    onSelect: select,
    options,
    railRender: ({ selectOption }) => (
      <TableBulkActionMenu
        disabled={batchUpdateStatus.isPending}
        icon={<ArrowRightLeftIcon className="h-4 w-4" />}
        label={BULK_STATUS_ACTION_LABEL}
        options={options}
        selectOption={selectOption}
      />
    ),
    render: ({ selectOption }) => (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            className="h-8 text-xs"
            disabled={batchUpdateStatus.isPending}
            size="sm"
            variant="outline"
          >
            <ArrowRightLeftIcon className="h-4 w-4" />
            {BULK_STATUS_ACTION_LABEL}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="center" data-preserve-artifact-selection="">
          {options.map((option) => (
            <DropdownMenuItem
              key={option.id}
              onClick={async () => {
                await selectOption(option);
              }}
            >
              {option.content}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    ),
  };
}

function resolveBulkStatusCapability(
  row: DocumentRowData
): ArtifactStatusCapability {
  return documentArtifactStatusCapability({
    documentType: row.type,
    operation: DocumentStatusMutationOperation.Bulk,
    rawStatus: documentRowStatusEvidence(row),
    statusMutation: row.statusMutation,
  });
}

function allowedBulkStatuses(
  rows: readonly DocumentRowData[],
  capabilities: readonly ArtifactStatusCapability[],
  allStatuses: readonly ArtifactStatus[]
): ArtifactStatus[] {
  if (rows.every((row) => row.statusMutation === undefined)) {
    return [...allStatuses];
  }
  return allStatuses.filter((status) =>
    capabilities.every(
      (capability) =>
        capability.editable && capability.allowedTargets.includes(status)
    )
  );
}

export const BULK_STATUS_ACTION_ID = "bulk-status";

export function statusUpdateErrorMessage(
  error: unknown,
  count: number,
  statusLabel: string
): string {
  if (
    error instanceof ApiError &&
    error.code === DocumentStatusMutationErrorCode.StaleStatus
  ) {
    return count === 1
      ? "Could not update the item because the selection changed. Refresh and try again."
      : BULK_SELECTION_CHANGED_MESSAGE;
  }

  return `Could not set ${count === 1 ? "the item" : "all items"} to ${statusLabel} — that status isn't valid for every selected item.`;
}

const ISSUE_STATUSES = new Set<string>(ISSUE_STATUS_OPTIONS);
