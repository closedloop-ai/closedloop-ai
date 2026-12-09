import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import type { ImportGoogleDocsResponse } from "@repo/api/src/types/google";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { withOperationReceipts } from "@/lib/operation-receipts/operation-receipt-recorder";
import { errorResponse, parseBody, successResponse } from "@/lib/route-utils";
import { importedDocumentReceipt } from "../import-receipt";
import { googleService } from "../service";
import { importGoogleDocsValidator } from "../validators";

export const maxDuration = 300;

export const POST = withAnyAuth<
  ImportGoogleDocsResponse,
  "/integrations/google/import"
>(
  withOperationReceipts(
    OperationKind.Create,
    async ({ user }, request, _params, receipts) => {
      const { body, errorResponse: parseError } = await parseBody(
        request,
        importGoogleDocsValidator
      );

      if (parseError) {
        return parseError;
      }

      const result = await googleService.importDocsFromFolder(
        body.folderId,
        body.projectId,
        user.organizationId,
        user.id,
        importedDocumentReceipt(receipts)
      );

      if (!result.success) {
        return errorResponse(result.error, null, 400);
      }

      return successResponse({
        importedCount: result.importedCount,
        totalDocsInFolder: result.totalDocsInFolder,
        artifacts: result.artifacts,
        failures: result.failures,
      });
    }
  )
);
