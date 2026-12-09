import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import type { BatchMutationRoute } from "@repo/api/src/types/batch-mutation-routes";
import { Status } from "@repo/api/src/types/result";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { newBulkTransactionId } from "@/lib/bulk-mutation-transaction";
import { withOperationReceipts } from "@/lib/operation-receipts/operation-receipt-recorder";
import {
  badRequestResponse,
  errorResponse,
  notFoundResponse,
  parseBody,
  successResponse,
} from "@/lib/route-utils";
import {
  captureBulkAssignActivity,
  emitBulkAssignSideEffects,
} from "../bulk-assign-side-effects";
import { bulkAssignReceiptRecorder } from "../session-operation-receipt";
import { sessionWriteService } from "../session-write-service";
import { agentSessionBulkAssignBodySchema } from "../validators";
import type { AgentSessionBulkAssignResponse } from "../write-contract";

export const POST = withAnyAuth<
  AgentSessionBulkAssignResponse,
  typeof BatchMutationRoute.AgentSessionsAssign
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
        const result = await sessionWriteService.bulkAssignSessions(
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
          return successResponse(result.value.response);
        }
        if (result.error === Status.NotFound) {
          return notFoundResponse("Agent session");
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
