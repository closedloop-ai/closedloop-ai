import type { BatchMoveArtifactsResult } from "@repo/api/src/types/artifact";
import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import type { BatchMutationRoute } from "@repo/api/src/types/batch-mutation-routes";
import { Status } from "@repo/api/src/types/result";
import { withDb } from "@repo/database";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  captureBatchMoveActivity,
  emitBatchMoveSideEffects,
} from "@/lib/batch-move-side-effects";
import { newBulkTransactionId } from "@/lib/bulk-mutation-transaction";
import { statusMutationErrorResponse } from "@/lib/mutation-error-response";
import { withOperationReceipts } from "@/lib/operation-receipts/operation-receipt-recorder";
import {
  badRequestResponse,
  errorResponse,
  notFoundResponse,
  parseBody,
  successResponse,
} from "@/lib/route-utils";
import { batchMoveReceiptRecorder } from "../batch-move-receipts";
import { artifactLinksService } from "../service";
import { batchMoveArtifactsValidator } from "../validators";

const BATCH_MOVE_TX_OPTIONS = { timeout: 30_000, maxWait: 5000 } as const;

export const POST = withAnyAuth<
  BatchMoveArtifactsResult,
  typeof BatchMutationRoute.ArtifactLinksMove
>(
  withOperationReceipts(
    OperationKind.Move,
    async ({ authMethod, user }, request, _params, receipts) => {
      try {
        const { body, errorResponse: parseError } = await parseBody(
          request,
          batchMoveArtifactsValidator
        );
        if (parseError) {
          return parseError;
        }

        const transactionId = newBulkTransactionId();
        const recordReceipts = batchMoveReceiptRecorder(receipts);
        const result = await withDb.tx(async (tx) => {
          const moved = await artifactLinksService.batchMoveArtifacts(
            user.organizationId,
            body
          );
          if (moved.ok) {
            await captureBatchMoveActivity(tx, {
              user,
              authMethod,
              projectChanges: moved.value.projectChanges,
              transactionId,
              surface: body.surface,
            });
            await recordReceipts?.(tx, moved.value.projectChanges);
          }
          return moved;
        }, BATCH_MOVE_TX_OPTIONS);

        if (result.ok) {
          emitBatchMoveSideEffects({
            user,
            authMethod,
            projectChanges: result.value.projectChanges,
            transactionId,
            surface: body.surface,
          });
          const {
            movedArtifacts,
            movedRootIds,
            notFoundArtifactIds,
            priorProjectIds,
          } = result.value;
          return successResponse({
            movedArtifacts,
            ...(priorProjectIds === undefined ? {} : { priorProjectIds }),
            ...(movedRootIds === undefined
              ? {}
              : { movedRootIds, notFoundArtifactIds }),
          });
        }

        if (typeof result.error === "object") {
          return statusMutationErrorResponse(result.error);
        }
        if (result.error === Status.NotFound) {
          return notFoundResponse("Artifact");
        }
        if (result.error === Status.BadRequest) {
          return badRequestResponse("Target project not found");
        }
        return badRequestResponse("Failed to move items");
      } catch (error) {
        return errorResponse("Failed to move artifacts", error);
      }
    }
  ),
  { requiredScopes: ["write"] }
);
