import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import type { BatchMutationResponse } from "@repo/api/src/types/batch-mutation-result";
import { Status } from "@repo/api/src/types/result";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  batchMutationResponse,
  orderBatchResults,
} from "@/lib/batch-mutation-response";
import { newBulkTransactionId } from "@/lib/bulk-mutation-transaction";
import { withOperationReceipts } from "@/lib/operation-receipts/operation-receipt-recorder";
import {
  badRequestResponse,
  errorResponse,
  parseBody,
} from "@/lib/route-utils";
import {
  captureBulkAssignActivity,
  emitBulkAssignSideEffects,
} from "../../bulk-assign-side-effects";
import { sessionBulkAssignItemService } from "../../session-bulk-assign-item-service";
import { bulkAssignReceiptRecorder } from "../../session-operation-receipt";
import { agentSessionBulkAssignBodySchema } from "../../validators";

export const POST = withAnyAuth<
  BatchMutationResponse,
  "/agent-sessions/bulk-assign/v2"
>(
  withOperationReceipts(
    OperationKind.UpdateFields,
    async ({ authMethod, user }, request, _params, receipts) => {
      try {
        const { body, errorResponse: parseError } = await parseBody(
          request,
          agentSessionBulkAssignBodySchema
        );
        if (parseError) {
          return parseError;
        }

        const transactionId = newBulkTransactionId();
        const recordReceipts = bulkAssignReceiptRecorder(receipts);
        const result = await sessionBulkAssignItemService.bulkAssign(
          {
            organizationId: user.organizationId,
            sessionIds: body.sessionIds,
            field: body.field,
            value: body.value,
          },
          async (tx, commit) => {
            await captureBulkAssignActivity(tx, {
              user,
              authMethod,
              changes: commit.changes,
              transactionId,
            });
            await recordReceipts?.(tx, commit.changes);
          }
        );
        if (result.ok) {
          emitBulkAssignSideEffects({
            user,
            authMethod,
            changes: result.value.changes,
            transactionId,
          });
          return batchMutationResponse(
            orderBatchResults(body.sessionIds, result.value.results),
            transactionId
          );
        }
        if (result.error === Status.BadRequest) {
          return badRequestResponse("Unknown project for this organization");
        }
        return errorResponse("Failed to assign agent sessions", result.error);
      } catch (error) {
        return errorResponse("Failed to assign agent sessions", error);
      }
    }
  ),
  { requiredScopes: ["write"] }
);
