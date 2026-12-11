import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import type { Document } from "@repo/api/src/types/document";
import { fieldsThatMoved } from "@/lib/operation-receipts/changed-fields";
import type { OperationReceiptWrite } from "@/lib/operation-receipts/operation-receipt-writer";

export const DOCUMENT_UPDATE_FIELDS = [
  "title",
  "fileName",
  "status",
  "priority",
  "dueDate",
  "projectId",
  "assigneeId",
  "approverId",
  "sortOrder",
] as const satisfies readonly (keyof Document)[];

export function changedDocumentFields(
  requested: Partial<Record<(typeof DOCUMENT_UPDATE_FIELDS)[number], unknown>>,
  previous: Document,
  next: Document
): string[] {
  return fieldsThatMoved(DOCUMENT_UPDATE_FIELDS, requested, previous, next);
}

export function updateFieldsReceiptWrite(
  documentId: string,
  changedFields: readonly string[]
): OperationReceiptWrite {
  return {
    operationKind: OperationKind.UpdateFields,
    outcome:
      changedFields.length > 0
        ? OperationReceiptOutcome.Committed
        : OperationReceiptOutcome.NoOp,
    targetArtifactId: documentId,
    changedFields,
  };
}
