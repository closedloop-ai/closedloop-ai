import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import { DOCUMENT_THREAD_REQUEST_MAX_BYTES } from "@repo/api/src/types/comment";
import { documentThreadReplyDraftSchema } from "@repo/api/src/types/document-thread-reply";
import type { NextRequest } from "next/server";
import { recordCommentReceipt } from "@/app/comments/comment-receipt";
import { documentThreadAdapter } from "@/app/comments/service/legacy-document-thread-adapter";
import { documentThreadAdapterResponse } from "@/app/documents/[id]/threads/document-thread-adapter-responses";
import { documentService } from "@/app/documents/document-service";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import type {
  AuthContext,
  AuthenticatedJsonResponse,
  RouteContext,
} from "@/lib/auth/with-auth";
import { resolveDocumentId } from "@/lib/identifier-utils";
import {
  type OperationReceiptRecorder,
  withOperationReceipts,
} from "@/lib/operation-receipts/operation-receipt-recorder";
import { errorResponse, notFoundResponse, parseBody } from "@/lib/route-utils";

export const POST = withAnyAuth<
  { threadId: string; commentId: string },
  "/documents/[id]/threads/[threadId]/replies"
>(withOperationReceipts(OperationKind.Comment, replyToThreadResponse));

async function replyToThreadResponse(
  { user }: AuthContext,
  request: NextRequest,
  params: RouteContext<"/documents/[id]/threads/[threadId]/replies">["params"],
  receipts: OperationReceiptRecorder
): Promise<AuthenticatedJsonResponse<{ threadId: string; commentId: string }>> {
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

  const { body, errorResponse: parseError } = await parseBody(
    request,
    documentThreadReplyDraftSchema,
    { maxBytes: DOCUMENT_THREAD_REQUEST_MAX_BYTES }
  );
  if (parseError) {
    return parseError;
  }

  try {
    const replied = await documentThreadAdapter.replyToThread(
      {
        viewer: { organizationId: user.organizationId, userId: user.id },
        artifactId: resolvedId,
        threadId,
        body: body.body,
      },
      recordCommentReceipt(receipts, OperationKind.Comment)
    );
    return documentThreadAdapterResponse(replied, receipts, REPLY_FAILED);
  } catch (error) {
    return errorResponse(REPLY_FAILED, error);
  }
}

const REPLY_FAILED = "Failed to reply to thread";
