import { ArtifactFieldEditField } from "@repo/api/src/types/artifact-field-edit-receipt";
import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import type { BatchMutationRoute } from "@repo/api/src/types/batch-mutation-routes";
import {
  batchSelectionErrorResponse,
  resolveBatchSelection,
  withLockedBatchSelection,
} from "@/app/documents/batch-selection-resolver";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { newBulkTransactionId } from "@/lib/bulk-mutation-transaction";
import { statusMutationErrorResponse } from "@/lib/mutation-error-response";
import { withOperationReceipts } from "@/lib/operation-receipts/operation-receipt-recorder";
import { errorResponse, parseBody, successResponse } from "@/lib/route-utils";
import { emitBatchFieldEditRefusalAnalytics } from "../batch-field-edit-refusal-analytics";
import {
  captureBatchStatusActivity,
  emitBatchStatusSideEffects,
} from "../batch-status-side-effects";
import { batchFieldUpdateReceiptRecorder } from "../document-batch-field-receipts";
import {
  documentStatusMutationService,
  validateUndoTransactionReference,
} from "../document-status-mutation-service";
import { batchUpdateStatusValidator } from "../validators";

export const POST = withAnyAuth<
  string[],
  typeof BatchMutationRoute.DocumentsUpdateStatus
>(
  withOperationReceipts(
    OperationKind.UpdateFields,
    async ({ authMethod, user }, request, _params, receipts) => {
      try {
        const { body, errorResponse: parseError } = await parseBody(
          request,
          batchUpdateStatusValidator
        );
        if (parseError) {
          return parseError;
        }

        const undoReference = await validateUndoTransactionReference(
          user.organizationId,
          body.undoOfTransactionId
        );
        if (!undoReference.ok) {
          return statusMutationErrorResponse(undoReference.error);
        }

        const plan = await resolveBatchSelection(body, {
          organizationId: user.organizationId,
          viewerUserId: user.id,
        });
        if (!plan.ok) {
          return batchSelectionErrorResponse(plan.error);
        }

        const transactionId = newBulkTransactionId();

        const sideEffectInput = {
          user,
          authMethod,
          status: body.status,
          surface: body.surface,
          transactionId,
          undoOfTransactionId: body.undoOfTransactionId,
        };
        const recordReceipts = batchFieldUpdateReceiptRecorder(
          receipts,
          ArtifactFieldEditField.Status
        );
        const outcome = await withLockedBatchSelection(
          plan.value,
          user.organizationId,
          async (tx, documentIds) => {
            const written =
              await documentStatusMutationService.batchUpdateStatus(
                documentIds,
                body.status,
                user.organizationId,
                body.expectedStatusById,
                user.id
              );
            if (written.ok) {
              await captureBatchStatusActivity(tx, {
                ...sideEffectInput,
                transitions: written.value.transitions,
                changedIds: written.value.changedIds,
              });
              await recordReceipts?.(tx, {
                appliedIds: written.value.updatedIds,
                changedIds: written.value.changedIds,
              });
            }
            return written;
          }
        );
        if (!outcome.ok) {
          return batchSelectionErrorResponse(outcome.error);
        }
        const updateResult = outcome.value;
        if (!updateResult.ok) {
          emitBatchFieldEditRefusalAnalytics({
            organizationId: user.organizationId,
            userId: user.id,
            authMethod,
            field: ArtifactFieldEditField.Status,
            surface: body.surface,
            after: body.status,
            error: updateResult.error,
          });
          return statusMutationErrorResponse(updateResult.error);
        }
        const { updatedIds, changedIds, transitions } = updateResult.value;

        await emitBatchStatusSideEffects({
          ...sideEffectInput,
          transitions,
          changedIds,
        });

        return successResponse(updatedIds);
      } catch (error) {
        return errorResponse("Failed to update document statuses", error);
      }
    }
  ),
  { requiredScopes: ["write"] }
);
