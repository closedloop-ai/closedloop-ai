import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import {
  type CommentThreadWithComments,
  DOCUMENT_THREAD_REQUEST_MAX_BYTES,
  documentThreadMentionsSchema,
  ThreadSource,
  ThreadStatus,
} from "@repo/api/src/types/comment";
import { success } from "@repo/api/src/types/common";
import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { recordCommentReceipt } from "@/app/comments/comment-receipt";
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
import { documentThreadAdapter } from "../../../comments/service/legacy-document-thread-adapter";
import { documentThreadAdapterResponse } from "./document-thread-adapter-responses";

const getThreadsValidator = z.object({
  source: z.enum(ThreadSource).optional(),
  status: z.enum(ThreadStatus).optional(),
});

const createThreadValidator = z.object({
  body: z.string().min(1),
  anchorText: z.string().min(1).optional(),
  mentions: documentThreadMentionsSchema.optional(),
});

export const POST = withAnyAuth<
  { commentId: string; threadId: string },
  "/documents/[id]/threads"
>(withOperationReceipts(OperationKind.Comment, createThreadResponse));

async function createThreadResponse(
  { user }: AuthContext,
  request: NextRequest,
  params: RouteContext<"/documents/[id]/threads">["params"],
  receipts: OperationReceiptRecorder
): Promise<AuthenticatedJsonResponse<{ commentId: string; threadId: string }>> {
  try {
    const { id } = await params;

    const resolvedId = await resolveDocumentId(id, user.organizationId);
    if (!resolvedId) {
      return notFoundResponse("Artifact");
    }

    const artifact = await documentService.findById(
      resolvedId,
      user.organizationId
    );
    if (!artifact) {
      return notFoundResponse("Artifact");
    }

    const { body, errorResponse: parseError } = await parseBody(
      request,
      createThreadValidator,
      { maxBytes: DOCUMENT_THREAD_REQUEST_MAX_BYTES }
    );
    if (parseError) {
      return parseError;
    }

    const created = await documentThreadAdapter.createThread(
      {
        viewer: { organizationId: user.organizationId, userId: user.id },
        document: artifact,
        body: body.body,
        anchorText: body.anchorText,
        mentions: body.mentions,
      },
      recordCommentReceipt(receipts, OperationKind.Comment)
    );
    return documentThreadAdapterResponse(
      created,
      receipts,
      CREATE_THREAD_FAILED
    );
  } catch (error) {
    return errorResponse(CREATE_THREAD_FAILED, error);
  }
}

export const GET = withAnyAuth<
  CommentThreadWithComments[],
  "/documents/[id]/threads"
>(async ({ user }, request, params) => {
  const { id } = await params;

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

  const result = getThreadsValidator.safeParse(
    Object.fromEntries(request.nextUrl.searchParams)
  );
  if (!result.success) {
    return errorResponse("Invalid query params", result.error, 400);
  }

  const filter = { source: result.data.source, status: result.data.status };
  const threads = await documentThreadAdapter.listThreads(
    user.organizationId,
    resolvedId,
    filter
  );

  return NextResponse.json(success(threads));
});

const CREATE_THREAD_FAILED = "Failed to create thread";
