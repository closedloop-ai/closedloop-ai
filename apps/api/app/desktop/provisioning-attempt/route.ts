import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import type { DesktopProvisioningAttempt } from "@repo/api/src/types/electron";
import { z } from "zod";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { withOperationReceipts } from "@/lib/operation-receipts/operation-receipt-recorder";
import { forbiddenResponse, parseBody } from "@/lib/route-utils";

const provisioningAttemptRequest = z
  .object({
    webAppOrigin: z.string().trim().min(1).max(2048),
    platform: z.string().trim().min(1).max(64),
  })
  .strict();

export const POST = withAnyAuth<
  DesktopProvisioningAttempt,
  "/desktop/provisioning-attempt"
>(
  withOperationReceipts(OperationKind.SettingsWrite, async (_auth, request) => {
    const { errorResponse: parseErrorResponse } = await parseBody(
      request,
      provisioningAttemptRequest
    );
    if (parseErrorResponse) {
      return parseErrorResponse;
    }

    return forbiddenResponse();
  })
);
