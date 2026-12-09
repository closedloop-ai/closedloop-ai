import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import { sessionMeshPresenceBatchValidator } from "@repo/api/src/types/session-mesh";
import {
  withOperationReceipt,
  withOperationReceipts,
} from "@/lib/operation-receipts/operation-receipt-recorder";
import { errorResponse, parseBody, successResponse } from "@/lib/route-utils";
import { withSessionMeshAuth } from "../../auth";
import { recordSessionMeshWrite } from "../../mesh-write-receipt";
import { sessionMeshService } from "../../service";

export const POST = withSessionMeshAuth(
  withOperationReceipts(
    OperationKind.SessionMeshWrite,
    async ({ user }, request, _params, receipts) => {
      try {
        const { body, errorResponse: parseError } = await parseBody(
          request,
          sessionMeshPresenceBatchValidator
        );
        if (parseError) {
          return parseError;
        }
        const { results, wakes } = await sessionMeshService.upsertPresenceBatch(
          {
            organizationId: user.organizationId,
            userId: user.id,
            presences: body.presences,
          },
          recordSessionMeshWrite(receipts)
        );
        return successResponse(
          withOperationReceipt(
            { results, ...(wakes.length > 0 ? { wakes } : {}) },
            receipts
          )
        );
      } catch (error) {
        return errorResponse("Failed to update Session Mesh presence", error);
      }
    }
  ),
  { requiredScopes: ["write"] }
);
