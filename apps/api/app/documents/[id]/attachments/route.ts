import {
  type AttachmentByteBudgetExceededError,
  AttachmentUploadError,
  type CreateAttachmentResponse,
  type FileAttachment,
} from "@repo/api/src/types/attachment";
import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import { log } from "@repo/observability/log";
import {
  attachmentBodyRejectionLogFields,
  attachmentByteBudgetExceededResponse,
  attachmentUploadRateLimitResponse,
} from "@/app/documents/attachment-route-responses";
import {
  attachmentsService,
  DOCUMENT_NOT_FOUND_ERROR,
  INVALID_INLINE_ATTACHMENT_UPLOAD_ERROR,
} from "@/app/documents/attachments-service";
import { documentAttachReceiptWrite } from "@/app/documents/document-attach-receipt";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { resolveDocumentId } from "@/lib/identifier-utils";
import {
  withOperationReceipt,
  withOperationReceipts,
} from "@/lib/operation-receipts/operation-receipt-recorder";
import {
  badRequestResponse,
  errorResponse,
  notFoundResponse,
  parseBody,
  parseQueryParams,
  successResponse,
} from "@/lib/route-utils";
import { isRecord } from "@/lib/type-guards";
import {
  createAttachmentValidator,
  listAttachmentsQueryValidator,
} from "./validators";

type CreateAttachmentDiagnostics = {
  mimeType?: string;
  purpose?: string;
  sizeBytes?: number;
};

function getCreateAttachmentDiagnostics(
  value: unknown
): CreateAttachmentDiagnostics {
  if (!isRecord(value)) {
    return {};
  }

  return {
    mimeType: typeof value.mimeType === "string" ? value.mimeType : undefined,
    purpose: typeof value.purpose === "string" ? value.purpose : undefined,
    sizeBytes:
      typeof value.sizeBytes === "number" ? value.sizeBytes : undefined,
  };
}

async function readCreateAttachmentDiagnostics(
  request: Request
): Promise<CreateAttachmentDiagnostics> {
  try {
    return getCreateAttachmentDiagnostics(await request.clone().json());
  } catch {
    return {};
  }
}

export const POST = withAnyAuth<
  CreateAttachmentResponse,
  "/documents/[id]/attachments"
>(
  withOperationReceipts(
    OperationKind.Attach,
    async ({ user }, request, params, receipts) => {
      try {
        const { id } = await params;
        const diagnostics = await readCreateAttachmentDiagnostics(request);
        const resolvedId = await resolveDocumentId(id, user.organizationId);
        if (!resolvedId) {
          log.warn(
            "[documents/attachments] Attachment upload document not found",
            {
              documentId: id,
              ...diagnostics,
              reason: "document_not_found",
            }
          );
          return notFoundResponse("Document");
        }

        const {
          body,
          errorResponse: parseError,
          issues,
        } = await parseBody(request, createAttachmentValidator);
        if (parseError) {
          log.warn(
            "[documents/attachments] Attachment upload validation rejected",
            {
              documentId: resolvedId,
              ...diagnostics,
              ...attachmentBodyRejectionLogFields(parseError.status, issues),
            }
          );
          return parseError;
        }

        const { filename, mimeType, purpose, sizeBytes } = body;

        const result = await attachmentsService.requestDirectUpload(
          resolvedId,
          user.organizationId,
          user.id,
          filename,
          mimeType,
          sizeBytes,
          purpose,
          receipts.whenRecording((tx) =>
            receipts.record(tx, documentAttachReceiptWrite(resolvedId))
          )
        );
        if (result.ok === false) {
          return mapAttachmentUploadFailure(result.error);
        }

        return successResponse(withOperationReceipt(result.value, receipts));
      } catch (error) {
        if (
          error instanceof Error &&
          error.message === DOCUMENT_NOT_FOUND_ERROR
        ) {
          return notFoundResponse("Document");
        }
        if (
          error instanceof Error &&
          error.message === INVALID_INLINE_ATTACHMENT_UPLOAD_ERROR
        ) {
          return badRequestResponse(error.message);
        }
        return errorResponse("Failed to create attachment", error);
      }
    }
  )
);

export const GET = withAnyAuth<FileAttachment[], "/documents/[id]/attachments">(
  async ({ user }, request, params) => {
    try {
      const { params: query, errorResponse: queryError } = parseQueryParams(
        request,
        listAttachmentsQueryValidator
      );
      if (queryError) {
        return queryError;
      }

      const { id } = await params;
      const resolvedId = await resolveDocumentId(id, user.organizationId);
      if (!resolvedId) {
        return notFoundResponse("Document");
      }

      const attachments = await attachmentsService.listByDocument(
        resolvedId,
        user.organizationId,
        query.purpose
      );

      return successResponse(attachments);
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === DOCUMENT_NOT_FOUND_ERROR
      ) {
        return notFoundResponse("Document");
      }
      return errorResponse("Failed to list attachments", error);
    }
  }
);

function mapAttachmentUploadFailure(
  error: AttachmentUploadError | AttachmentByteBudgetExceededError
) {
  if (error.type === AttachmentUploadError.ByteBudgetExceeded) {
    return attachmentByteBudgetExceededResponse(error);
  }
  return attachmentUploadRateLimitResponse(error.retryAfterSeconds);
}
