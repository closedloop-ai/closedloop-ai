import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import type {
  RegisterComputeTargetInput,
  RegisterComputeTargetResponse,
} from "@repo/api/src/types/compute-target";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { buildDesktopServerCapabilities } from "@/lib/desktop-server-capabilities";
import {
  withOperationReceipt,
  withOperationReceipts,
} from "@/lib/operation-receipts/operation-receipt-recorder";
import { recordOrganizationWrite } from "@/lib/organization-write-receipt";
import {
  conflictResponse,
  errorResponse,
  parseBody,
  successResponse,
} from "@/lib/route-utils";
import { computeTargetsService } from "../service";
import { registerComputeTargetValidator } from "../validators";

export const POST = withAnyAuth<
  RegisterComputeTargetResponse,
  "/compute-targets/register"
>(
  withOperationReceipts(
    OperationKind.OrganizationWrite,
    async (
      { user, desktopSessionId, apiKeyId },
      request,
      _params,
      receipts
    ) => {
      try {
        const { body, errorResponse: parseError } = await parseBody(
          request,
          registerComputeTargetValidator
        );

        if (parseError || !body) {
          return parseError;
        }

        const target = await computeTargetsService.register(
          user.organizationId,
          user.id,
          body as RegisterComputeTargetInput,
          recordOrganizationWrite(receipts),
          { desktopSessionId, apiKeyId, request }
        );

        if (!target.ok) {
          return conflictResponse(
            "Desktop gateway identity is already bound to another target"
          );
        }

        return successResponse(
          withOperationReceipt(
            {
              id: target.value.id,
              machineName: target.value.machineName,
              isOnline: true,
              serverCapabilities: buildDesktopServerCapabilities(),
            },
            receipts
          )
        );
      } catch (error) {
        return errorResponse("Failed to register compute target", error);
      }
    }
  )
);
