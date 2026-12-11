import { ArtifactFieldEditField } from "@repo/api/src/types/artifact-field-edit-receipt";
import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import type { BatchMutationResponse } from "@repo/api/src/types/batch-mutation-result";
import { ArtifactType, type TransactionClient } from "@repo/database";
import {
  batchSelectionErrorResponse,
  resolveBatchSelection,
  withLockedBatchSelection,
} from "@/app/documents/batch-selection-resolver";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  batchMutationResponse,
  orderBatchResults,
} from "@/lib/batch-mutation-response";
import { newBulkTransactionId } from "@/lib/bulk-mutation-transaction";
import { withOperationReceipts } from "@/lib/operation-receipts/operation-receipt-recorder";
import { errorResponse, parseBody } from "@/lib/route-utils";
import {
  artifactBulkPriorityService,
  type BulkPriorityPerItemSuccess,
  PRIORITY_ARTIFACT_TYPE_BY_BATCH_KIND,
} from "../../artifact-bulk-priority-service";
import {
  emitBatchItemFieldEditRefusalAnalytics,
  hasBatchItemFieldEditRefusal,
} from "../../batch-field-edit-refusal-analytics";
import {
  captureBatchPriorityActivity,
  emitBatchPrioritySideEffects,
} from "../../batch-priority-side-effects";
import {
  appliedBatchItemIds,
  batchFieldUpdateReceiptRecorder,
} from "../../document-batch-field-receipts";
import { batchUpdatePriorityValidator } from "../../validators";

export const POST = withAnyAuth<
  BatchMutationResponse,
  "/documents/batch-update-priority/v2"
>(
  withOperationReceipts(
    OperationKind.UpdateFields,
    async ({ authMethod, user }, request, _params, receipts) => {
      try {
        const { body, errorResponse: parseError } = await parseBody(
          request,
          batchUpdatePriorityValidator
        );
        if (parseError) {
          return parseError;
        }

        const kindType =
          body.kind === undefined
            ? ArtifactType.DOCUMENT
            : PRIORITY_ARTIFACT_TYPE_BY_BATCH_KIND[body.kind];
        const sessionOrBranchType =
          kindType === ArtifactType.DOCUMENT ? undefined : kindType;

        const transactionId = newBulkTransactionId();

        const recordReceipts = batchFieldUpdateReceiptRecorder(
          receipts,
          ArtifactFieldEditField.Priority
        );
        const recordWrite = async (
          tx: TransactionClient,
          written: BulkPriorityPerItemSuccess
        ) => {
          await captureBatchPriorityActivity(tx, {
            user,
            authMethod,
            priority: body.priority,
            surface: body.surface,
            changedIds: written.changedIds,
            beforePriorities: written.beforePriorities,
            transactionId,
          });
          await recordReceipts?.(tx, {
            appliedIds: appliedBatchItemIds(written.resultsById),
            changedIds: written.changedIds,
          });
        };

        let documentIds: string[];
        let written: BulkPriorityPerItemSuccess;
        if (sessionOrBranchType === undefined) {
          const plan = await resolveBatchSelection(body, {
            organizationId: user.organizationId,
            viewerUserId: user.id,
          });
          if (!plan.ok) {
            return batchSelectionErrorResponse(plan.error);
          }
          const outcome = await withLockedBatchSelection(
            plan.value,
            user.organizationId,
            async (tx, lockedIds) => {
              const result =
                await artifactBulkPriorityService.batchUpdatePriorityPerItem(
                  lockedIds,
                  body.priority,
                  user.organizationId,
                  body.expectedPriorityById
                );
              await recordWrite(tx, result);
              return { documentIds: lockedIds, written: result };
            }
          );
          if (!outcome.ok) {
            return batchSelectionErrorResponse(outcome.error);
          }
          ({ documentIds, written } = outcome.value);
        } else {
          documentIds = body.documentIds ?? [];
          written =
            await artifactBulkPriorityService.batchUpdatePriorityPerItemRecorded(
              {
                artifactIds: documentIds,
                artifactType: sessionOrBranchType,
                priority: body.priority,
                organizationId: user.organizationId,
                expectedPriorityById: body.expectedPriorityById,
                recordWrite,
              }
            );
        }
        const { beforePriorities, changedIds, resultsById } = written;

        emitBatchPrioritySideEffects({
          user,
          authMethod,
          priority: body.priority,
          surface: body.surface,
          changedIds,
          beforePriorities,
          transactionId,
          reportNoChange: !hasBatchItemFieldEditRefusal(resultsById.values()),
          ...(sessionOrBranchType === undefined
            ? {}
            : { artifactType: sessionOrBranchType }),
        });
        emitBatchItemFieldEditRefusalAnalytics({
          organizationId: user.organizationId,
          userId: user.id,
          authMethod,
          field: ArtifactFieldEditField.Priority,
          surface: body.surface,
          after: body.priority,
          results: resultsById.values(),
        });

        return batchMutationResponse(
          orderBatchResults(documentIds, resultsById),
          transactionId
        );
      } catch (error) {
        return errorResponse("Failed to update document priorities", error);
      }
    }
  ),
  { requiredScopes: ["write"] }
);
