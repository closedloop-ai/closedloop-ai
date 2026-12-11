import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import { AuditAction } from "@repo/api/src/types/audit";
import { Status } from "@repo/api/src/types/result";
import type { TagBatchMutationResponse } from "@repo/api/src/types/tag-batch-mutation";
import { batchApplyTagService } from "@/app/tags/batch-apply-tag-service";
import { recordBatchTagWrite } from "@/app/tags/batch-tag-receipts";
import { emitBatchTagSideEffects } from "@/app/tags/batch-tag-side-effects";
import { batchEntityTagValidator } from "@/app/tags/validators";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { orderBatchResults } from "@/lib/batch-mutation-response";
import { newBulkTransactionId } from "@/lib/bulk-mutation-transaction";
import { withOperationReceipts } from "@/lib/operation-receipts/operation-receipt-recorder";
import {
  errorResponse,
  notFoundResponse,
  parseBody,
  successResponse,
} from "@/lib/route-utils";

export const POST = withAnyAuth<
  TagBatchMutationResponse,
  "/entity-tags/batch/v2"
>(
  withOperationReceipts(
    OperationKind.Tag,
    async ({ authMethod, user }, request, _params, receipts) => {
      try {
        const { body, errorResponse: parseError } = await parseBody(
          request,
          batchEntityTagValidator
        );
        if (parseError) {
          return parseError;
        }

        const transactionId = newBulkTransactionId();
        const result = await batchApplyTagService.applyPerItem(
          body.tagId,
          body.entityType,
          body.entityIds,
          user.organizationId,
          recordBatchTagWrite(receipts, OperationKind.Tag, {
            user,
            authMethod,
            action: AuditAction.ArtifactTagApplied,
            tagId: body.tagId,
            transactionId,
          })
        );

        if (result.ok) {
          emitBatchTagSideEffects({
            user,
            authMethod,
            action: AuditAction.ArtifactTagApplied,
            tagId: body.tagId,
            changedIds: result.value.newlyTaggedIds,
            transactionId,
          });
          return successResponse({
            results: orderBatchResults(body.entityIds, result.value.results),
            transactionId,
            appliedCount: result.value.newlyTaggedIds.length,
          });
        }

        if (result.error === Status.NotFound) {
          return notFoundResponse("Tag");
        }
        return errorResponse("Failed to apply tags", result.error);
      } catch (error) {
        return errorResponse("Failed to apply tags", error);
      }
    }
  ),
  { requiredScopes: ["write"] }
);
