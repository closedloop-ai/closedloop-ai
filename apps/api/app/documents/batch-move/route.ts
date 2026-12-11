import {
  ARTIFACT_BULK_ACTION_SCOPE,
  ArtifactBulkAction,
} from "@repo/api/src/types/artifact-bulk-action";
import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import type { BatchMutationRoute } from "@repo/api/src/types/batch-mutation-routes";
import { Status } from "@repo/api/src/types/result";
import {
  batchSelectionErrorResponse,
  resolveBatchSelection,
  withLockedBatchSelection,
} from "@/app/documents/batch-selection-resolver";
import { batchMoveReceiptRecorder } from "@/app/documents/document-batch-move-receipts";
import { documentBatchMoveService } from "@/app/documents/document-batch-move-service";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  captureBatchMoveActivity,
  emitBatchMoveSideEffects,
} from "@/lib/batch-move-side-effects";
import { newBulkTransactionId } from "@/lib/bulk-mutation-transaction";
import { withOperationReceipts } from "@/lib/operation-receipts/operation-receipt-recorder";
import {
  badRequestResponse,
  errorResponse,
  notFoundResponse,
  parseBody,
  successResponse,
} from "@/lib/route-utils";
import { batchMoveDocumentsValidator } from "../validators";

export const POST = withAnyAuth<
  string[],
  typeof BatchMutationRoute.DocumentsMove
>(
  withOperationReceipts(
    OperationKind.Move,
    async ({ authMethod, user }, request, _params, receipts) => {
      try {
        const { body, errorResponse: parseError } = await parseBody(
          request,
          batchMoveDocumentsValidator
        );
        if (parseError) {
          return parseError;
        }

        const plan = await resolveBatchSelection(body, {
          organizationId: user.organizationId,
          viewerUserId: user.id,
        });
        if (!plan.ok) {
          return batchSelectionErrorResponse(plan.error);
        }

        const transactionId = newBulkTransactionId();
        const recordReceipts = batchMoveReceiptRecorder(receipts);
        const outcome = await withLockedBatchSelection(
          plan.value,
          user.organizationId,
          async (tx, documentIds) => {
            const moved = await documentBatchMoveService.batchMove(
              documentIds,
              body.targetProjectId,
              user.organizationId
            );
            if (moved.ok) {
              await captureBatchMoveActivity(tx, {
                user,
                authMethod,
                projectChanges: moved.value.projectChanges,
                transactionId,
              });
              await recordReceipts?.(tx, moved.value.projectChanges);
            }
            return moved;
          }
        );
        if (!outcome.ok) {
          return batchSelectionErrorResponse(outcome.error);
        }
        const result = outcome.value;

        if (result.ok) {
          emitBatchMoveSideEffects({
            user,
            authMethod,
            projectChanges: result.value.projectChanges,
            transactionId,
          });
          return successResponse(result.value.movedIds);
        }

        if (result.error === Status.NotFound) {
          return notFoundResponse("Document");
        }
        if (result.error === Status.BadRequest) {
          return badRequestResponse("Target project not found");
        }
        return badRequestResponse("Failed to move documents");
      } catch (error) {
        return errorResponse("Failed to move artifacts", error);
      }
    }
  ),
  {
    requiredScopes: [
      ARTIFACT_BULK_ACTION_SCOPE[ArtifactBulkAction.ChangeProject],
    ],
  }
);
