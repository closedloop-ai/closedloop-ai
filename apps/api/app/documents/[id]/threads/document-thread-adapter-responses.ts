import { CommentErrorCode } from "@repo/api/src/types/comment-error-code";
import type { ApiResult } from "@repo/api/src/types/common";
import type { Result } from "@repo/api/src/types/result";
import type { NextResponse } from "next/server";
import { commentErrorHttpStatus } from "@/app/comments/comment-error-response";
import {
  DocumentAnchorTextError,
  type DocumentThreadAdapterError,
} from "@/app/comments/service/legacy-document-thread-adapter";
import {
  type OperationReceiptRecorder,
  withOperationReceipt,
} from "@/lib/operation-receipts/operation-receipt-recorder";
import {
  errorResponse,
  forbiddenResponse,
  notFoundResponse,
  successResponse,
} from "@/lib/route-utils";

export function documentThreadAdapterResponse<T extends object>(
  result: Result<T, DocumentThreadAdapterError>,
  receipts: OperationReceiptRecorder,
  failureMessage: string
): NextResponse<ApiResult<T>> {
  if (result.ok) {
    return successResponse(withOperationReceipt(result.value, receipts));
  }
  switch (result.error) {
    case DocumentAnchorTextError.NotFound:
      return errorResponse(ANCHOR_TEXT_NOT_FOUND_ERROR, result.error, 400);
    case DocumentAnchorTextError.DocumentMissing:
      return errorResponse(failureMessage, result.error, 404);
    case DocumentAnchorTextError.Unavailable:
      return errorResponse(failureMessage, result.error, 500);
    case CommentErrorCode.CapabilityDenied:
      return forbiddenResponse();
    case CommentErrorCode.NotFound:
      return notFoundResponse("Thread");
    default:
      return errorResponse(
        failureMessage,
        result.error,
        commentErrorHttpStatus(result.error)
      );
  }
}

export const ANCHOR_TEXT_NOT_FOUND_ERROR = "Anchor text not found in document";
