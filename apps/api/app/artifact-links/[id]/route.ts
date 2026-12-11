import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import { withSessionAllocationInvalidation } from "@/app/agent-sessions/service/attribution/allocation-invalidation-sink";
import { blockedDependentUnblockService } from "@/app/documents/blocked-dependent-unblock-service";
import { runWithAttributionEvidenceGate } from "@/lib/attribution-evidence-gate-scope";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { createOperationReceiptRecorder } from "@/lib/operation-receipts/operation-receipt-recorder";
import { deleteResponse, errorResponse } from "@/lib/route-utils";
import { readLinkWriteAttributionEvidence } from "../link-implementation-evidence";
import { artifactLinksService } from "../service";

export const DELETE = withAnyAuth<{ deleted: true }, "/artifact-links/[id]">(
  (auth, request, params) =>
    runWithAttributionEvidenceGate(() =>
      withSessionAllocationInvalidation(async () => {
        const { user } = auth;
        try {
          const routeParams = await params;
          const receipts = await createOperationReceiptRecorder(
            auth,
            request,
            routeParams
          );
          const { id } = routeParams;
          await readLinkWriteAttributionEvidence(user.organizationId);
          const { unblockCandidateIds } = await artifactLinksService.deleteLink(
            id,
            user.organizationId,
            receipts.whenRecording<{ deleted: boolean }>((tx, { deleted }) =>
              receipts.record(tx, {
                operationKind: OperationKind.LinkDelete,
                outcome: deleted
                  ? OperationReceiptOutcome.Committed
                  : OperationReceiptOutcome.NoOp,
                ...(deleted ? { linkId: id } : {}),
              })
            )
          );
          await blockedDependentUnblockService.resolveBlocksForRemovedEdges({
            organizationId: user.organizationId,
            dependentIds: unblockCandidateIds,
          });
          await receipts.settle();
          return deleteResponse(receipts.receipt);
        } catch (error) {
          return errorResponse("Failed to delete artifact link", error);
        }
      })
    ),
  { requiredScopes: ["delete"] }
);
