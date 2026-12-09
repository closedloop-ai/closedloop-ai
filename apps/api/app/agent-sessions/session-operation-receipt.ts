import { ArtifactFieldEditField } from "@repo/api/src/types/artifact-field-edit-receipt";
import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import { updateFieldsReceiptWrite } from "@/app/documents/document-update-receipt";
import type { OperationReceiptRecorder } from "@/lib/operation-receipts/operation-receipt-recorder";
import type { OperationReceiptWrite } from "@/lib/operation-receipts/operation-receipt-writer";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";
import type { BulkAssignChange } from "./session-write-service";

export type SessionCreateWrite = { artifactId: string; created: boolean };

export type SessionFieldsWrite = { changedFields: string[] };

export const SESSION_NAME_CHANGED_FIELD = "name";

export function sessionCreateReceiptWrite(
  written: SessionCreateWrite
): OperationReceiptWrite {
  return written.created
    ? {
        operationKind: OperationKind.Create,
        outcome: OperationReceiptOutcome.Committed,
        targetArtifactId: written.artifactId,
        createdArtifactId: written.artifactId,
      }
    : {
        operationKind: OperationKind.Create,
        outcome: OperationReceiptOutcome.NoOp,
        targetArtifactId: written.artifactId,
      };
}

export function sessionFieldsReceiptRecorder(
  receipts: OperationReceiptRecorder,
  sessionId: string
): RecordWriteInTransaction<SessionFieldsWrite> | undefined {
  return receipts.whenRecording<SessionFieldsWrite>((tx, written) =>
    receipts.record(
      tx,
      updateFieldsReceiptWrite(sessionId, written.changedFields)
    )
  );
}

export function groupingFieldsReceiptRecorder(
  recordFields: RecordWriteInTransaction<SessionFieldsWrite> | undefined,
  request: { name?: string; priority?: unknown }
): RecordWriteInTransaction<SessionFieldsWrite> | undefined {
  return request.name === undefined && request.priority === undefined
    ? recordFields
    : undefined;
}

export function bulkAssignReceiptRecorder(
  receipts: OperationReceiptRecorder
): RecordWriteInTransaction<readonly BulkAssignChange[]> | undefined {
  return receipts.whenRecording<readonly BulkAssignChange[]>(
    async (tx, changes) => {
      for (const change of changes) {
        await receipts.record(
          tx,
          updateFieldsReceiptWrite(
            change.artifactId,
            change.before === change.after
              ? []
              : [ArtifactFieldEditField.ProjectId]
          )
        );
      }
    }
  );
}
