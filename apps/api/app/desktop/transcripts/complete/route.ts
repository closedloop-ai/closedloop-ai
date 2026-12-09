import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import {
  type TranscriptCompleteResponse,
  TranscriptUploadStatus,
  transcriptCompleteRequestSchema,
} from "@repo/api/src/types/desktop-transcripts";
import { transcriptSearchIndexService } from "@/app/search/transcript-search-indexer";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  withOperationReceipt,
  withOperationReceipts,
} from "@/lib/operation-receipts/operation-receipt-recorder";
import { parseBody, successResponse } from "@/lib/route-utils";
import { transcriptSyncService } from "../service";
import { transcriptCompleteReceiptWrite } from "../transcript-complete-receipt";
import { transcriptErrorResponse } from "../transcript-route-helpers";

const TRANSCRIPT_COMPLETE_MAX_BYTES = 8192;

export const POST = withAnyAuth<
  TranscriptCompleteResponse,
  "/desktop/transcripts/complete"
>(
  withOperationReceipts(
    OperationKind.DesktopSync,
    async ({ user, clerkUserId, authMethod }, request, _params, receipts) => {
      const { body, errorResponse: bodyError } = await parseBody(
        request,
        transcriptCompleteRequestSchema,
        { maxBytes: TRANSCRIPT_COMPLETE_MAX_BYTES }
      );
      if (bodyError) {
        return bodyError;
      }

      const result = await transcriptSyncService.complete(
        {
          request: body,
          organizationId: user.organizationId,
          userId: user.id,
          clerkUserId,
          authMethod,
        },
        receipts.whenRecording((tx, written) =>
          receipts.record(tx, transcriptCompleteReceiptWrite(written))
        )
      );

      if (result.ok) {
        if (result.value.status === TranscriptUploadStatus.Uploaded) {
          transcriptSearchIndexService.indexAfterCommit({
            organizationId: user.organizationId,
            computeTargetId: body.computeTargetId,
            externalSessionId: body.externalSessionId,
            fileKey: body.fileKey,
          });
        }
        return successResponse(withOperationReceipt(result.value, receipts));
      }
      return transcriptErrorResponse(result.error);
    }
  )
);
