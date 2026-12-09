import {
  ALLOWED_ATTACHMENT_MIME_TYPES,
  IMAGE_MIME_TYPES,
  MAX_ATTACHMENT_FILE_SIZE_BYTES,
  MAX_MEDIA_FILE_SIZE_BYTES,
  maxAttachmentSizeBytesForMimeType,
} from "@repo/api/src/types/attachment";
import type {
  CreateCommentDraftAttachmentRequest,
  ResolveCommentAttachmentsRequest,
} from "@repo/api/src/types/comment-attachment-transfer";
import { commentAttachmentIdsSchema } from "@repo/api/src/types/comment-thread-dto";
import { z } from "zod";
import { MAX_ATTACHMENT_FILENAME_LENGTH } from "@/app/documents/[id]/attachments/validators";

export const createCommentAttachmentRequestSchema = z
  .object({
    name: z.string().min(1).max(MAX_ATTACHMENT_FILENAME_LENGTH),
    mimeType: z.enum(ALLOWED_ATTACHMENT_MIME_TYPES),
    size: z.number().int().positive().max(MAX_MEDIA_FILE_SIZE_BYTES),
  })
  .refine(
    (input) => input.size <= maxAttachmentSizeBytesForMimeType(input.mimeType),
    { path: ["size"] }
  );

export type CreateCommentAttachmentRequest = z.infer<
  typeof createCommentAttachmentRequestSchema
>;

export const createCommentDraftAttachmentRequestSchema: z.ZodType<CreateCommentDraftAttachmentRequest> =
  z.object({
    name: z.string().min(1).max(MAX_ATTACHMENT_FILENAME_LENGTH),
    mimeType: z.enum(IMAGE_MIME_TYPES),
    size: z.number().int().positive().max(MAX_ATTACHMENT_FILE_SIZE_BYTES),
  } satisfies Record<keyof CreateCommentDraftAttachmentRequest, z.ZodTypeAny>);

export const resolveCommentAttachmentsRequestSchema: z.ZodType<ResolveCommentAttachmentsRequest> =
  z.object({
    attachmentIds: commentAttachmentIdsSchema.min(1),
  } satisfies Record<keyof ResolveCommentAttachmentsRequest, z.ZodTypeAny>);
