import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import { recordCommentReceipt } from "@/app/comments/comment-receipt";
import { documentThreadAdapter } from "@/app/comments/service/legacy-document-thread-adapter";
import { documentThreadAdapterResponse } from "@/app/documents/[id]/threads/document-thread-adapter-responses";
import { documentService } from "@/app/documents/document-service";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { resolveDocumentId } from "@/lib/identifier-utils";
import { withOperationReceipts } from "@/lib/operation-receipts/operation-receipt-recorder";
import { errorResponse, notFoundResponse } from "@/lib/route-utils";

export const POST = withAnyAuth<
  { status: string },
  "/documents/[id]/threads/[threadId]/resolve"
>(
  withOperationReceipts(
    OperationKind.Comment,
    async ({ user }, _request, params, receipts) => {
      const { id, threadId } = await params;

      const resolvedId = await resolveDocumentId(id, user.organizationId);
      if (!resolvedId) {
        return notFoundResponse("Artifact");
      }

      const artifact = await documentService.findByIdSimple(
        resolvedId,
        user.organizationId
      );
      if (!artifact) {
        return notFoundResponse("Artifact");
      }

      try {
        const resolved = await documentThreadAdapter.resolveThread(
          {
            viewer: { organizationId: user.organizationId, userId: user.id },
            artifactId: resolvedId,
            threadId,
          },
          recordCommentReceipt(receipts, OperationKind.Comment)
        );
        return documentThreadAdapterResponse(
          resolved,
          receipts,
          RESOLVE_FAILED
        );
      } catch (error) {
        return errorResponse(RESOLVE_FAILED, error);
      }
    }
  )
);

const RESOLVE_FAILED = "Failed to resolve thread";
