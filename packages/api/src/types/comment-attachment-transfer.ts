import { z } from "zod";
import {
  type AttachmentDownloadResponse,
  type ImageMimeType,
  InlineImageResolveSkipReason,
  type ResolvedInlineImage,
  type ResolveInlineImagesResponse,
  type SkippedInlineImage,
} from "./attachment.ts";

export type CommentAttachmentUpload = {
  attachmentId: string;
  uploadUrl: string;
};

export const commentAttachmentUploadSchema: z.ZodType<CommentAttachmentUpload> =
  z.object({
    attachmentId: z.string(),
    uploadUrl: z.string(),
  } satisfies Record<keyof CommentAttachmentUpload, z.ZodTypeAny>);

export const attachmentDownloadResponseSchema: z.ZodType<AttachmentDownloadResponse> =
  z.object({
    downloadUrl: z.string(),
  } satisfies Record<keyof AttachmentDownloadResponse, z.ZodTypeAny>);

export type CreateCommentDraftAttachmentRequest = {
  name: string;
  mimeType: ImageMimeType;
  size: number;
};

export type CommentDraftAttachmentUpload = CommentAttachmentUpload & {
  expiresAt: string;
};

export type CommentDraftAttachmentCompleted = {
  attachmentId: string;
};

export type ResolveCommentAttachmentsRequest = {
  attachmentIds: string[];
};

export type ResolvedCommentAttachmentImages = Pick<
  ResolveInlineImagesResponse,
  "images" | "skipped"
>;

export const resolvedCommentAttachmentImagesSchema: z.ZodType<ResolvedCommentAttachmentImages> =
  z.object({
    images: z.array(
      z.object({
        attachmentId: z.string(),
        url: z.string(),
        filename: z.string(),
        mimeType: z.string(),
        sizeBytes: z.number(),
        expiresAt: z.string(),
      } satisfies Record<keyof ResolvedInlineImage, z.ZodTypeAny>)
    ),
    skipped: z
      .array(
        z.object({
          attachmentId: z.string(),
          reason: z
            .enum(InlineImageResolveSkipReason)
            .catch(InlineImageResolveSkipReason.NotFound),
        } satisfies Record<keyof SkippedInlineImage, z.ZodTypeAny>)
      )
      .default([]),
  } satisfies Record<keyof ResolvedCommentAttachmentImages, z.ZodTypeAny>);
