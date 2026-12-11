export type FileAttachment = {
  id: string;
  artifactId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  createdById: string;
  purpose?: AttachmentPurpose;
  previewUrl?: string;
};

export const AttachmentPurpose = {
  Context: "context",
  Inline: "inline",
} as const;
export type AttachmentPurpose =
  (typeof AttachmentPurpose)[keyof typeof AttachmentPurpose];

export const AttachmentPurposeSelector = {
  Context: "context",
  Inline: "inline",
  All: "all",
} as const;
export type AttachmentPurposeSelector =
  (typeof AttachmentPurposeSelector)[keyof typeof AttachmentPurposeSelector];

export const MAX_ATTACHMENT_FILE_SIZE_BYTES = 10 * 1024 * 1024;
export const MAX_INLINE_IMAGE_ATTACHMENT_BYTES = 512 * 1024;
export const MAX_INLINE_IMAGE_ATTACHMENT_BASE64_CHARS =
  Math.ceil(MAX_INLINE_IMAGE_ATTACHMENT_BYTES / 3) * 4;
export const MAX_INLINE_IMAGE_ATTACHMENT_REQUEST_BODY_BYTES = 768 * 1024;
export const MAX_INLINE_IMAGE_RESOLVE_BATCH_SIZE = 50;
export const INLINE_ATTACHMENT_REF_PREFIX = "attachment://" as const;

export const AttachmentUploadError = {
  ByteBudgetExceeded: "byte_budget_exceeded",
  RateLimited: "rate_limited",
} as const;
export type AttachmentUploadError = {
  type: (typeof AttachmentUploadError)["RateLimited"];
  retryAfterSeconds: number;
};
export type AttachmentByteBudgetExceededError = {
  type: (typeof AttachmentUploadError)["ByteBudgetExceeded"];
  budgetBytes: number;
  usedBytes: number;
};

export const AttachmentUploadResponseErrorCode = {
  ByteBudgetExceeded: "attachment_byte_budget_exceeded",
  McpUploadDisabled: "mcp_attachment_upload_disabled",
  RateLimited: "attachment_upload_rate_limited",
} as const;
export type AttachmentUploadResponseErrorCode =
  (typeof AttachmentUploadResponseErrorCode)[keyof typeof AttachmentUploadResponseErrorCode];

export const CreateInlineImageAttachmentErrorCode = {
  ByteBudgetExceeded: AttachmentUploadError.ByteBudgetExceeded,
  DocumentNotFound: "document_not_found",
  InvalidBase64: "invalid_inline_image_base64",
  MimeMismatch: "inline_image_mime_mismatch",
  PayloadTooLarge: "inline_image_too_large",
  PersistenceFailed: "attachment_persistence_failed",
  RateLimited: AttachmentUploadError.RateLimited,
  StorageUnconfigured: "file_attachments_storage_unconfigured",
  StorageWriteFailed: "attachment_storage_write_failed",
  UnsupportedMimeType: "unsupported_image_mime_type",
} as const;
export type CreateInlineImageAttachmentErrorCode =
  (typeof CreateInlineImageAttachmentErrorCode)[keyof typeof CreateInlineImageAttachmentErrorCode];

export const IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
] as const;
export type ImageMimeType = (typeof IMAGE_MIME_TYPES)[number];

export function isImageMimeType(mimeType: string): mimeType is ImageMimeType {
  return IMAGE_MIME_TYPES.some((imageMimeType) => imageMimeType === mimeType);
}

export function buildInlineAttachmentRef(
  attachmentId: string
): `${typeof INLINE_ATTACHMENT_REF_PREFIX}${string}` {
  return `${INLINE_ATTACHMENT_REF_PREFIX}${attachmentId}`;
}

export function buildInlineAttachmentMarkdownImage(
  attachmentRef: `${typeof INLINE_ATTACHMENT_REF_PREFIX}${string}`,
  altText: string | undefined,
  filename: string
): string {
  const rawAltText =
    altText?.trim() || filename || DEFAULT_INLINE_IMAGE_ALT_TEXT;
  const escapedAltText = rawAltText
    .replace(MARKDOWN_ALT_TEXT_LINE_BREAK_REGEX, " ")
    .replace(MARKDOWN_ALT_TEXT_CLOSE_BRACKET_REGEX, String.raw`\]`)
    .trim();
  return `![${escapedAltText || DEFAULT_INLINE_IMAGE_ALT_TEXT}](${attachmentRef})`;
}

export function chunkInlineImageAttachmentIds(
  attachmentIds: readonly string[]
): string[][] {
  const chunks: string[][] = [];
  for (
    let index = 0;
    index < attachmentIds.length;
    index += MAX_INLINE_IMAGE_RESOLVE_BATCH_SIZE
  ) {
    chunks.push(
      attachmentIds.slice(index, index + MAX_INLINE_IMAGE_RESOLVE_BATCH_SIZE)
    );
  }
  return chunks;
}

const MARKDOWN_ALT_TEXT_CLOSE_BRACKET_REGEX = /]/g;
const MARKDOWN_ALT_TEXT_LINE_BREAK_REGEX = /[\r\n]+/g;
const DEFAULT_INLINE_IMAGE_ALT_TEXT = "image";

export function extractInlineImageAttachmentIds(content: string): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const match of content.matchAll(INLINE_IMAGE_REF_REGEX)) {
    const id = match[1];
    if (!seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}

export function replaceInlineImageAttachmentRefs(
  content: string,
  resolve: (attachmentId: string) => string | undefined
): string {
  return content.replaceAll(INLINE_IMAGE_REF_REGEX, (match, attachmentId) => {
    const resolved = resolve(attachmentId);
    return resolved
      ? match.replace(buildInlineAttachmentRef(attachmentId), resolved)
      : match;
  });
}

const INLINE_IMAGE_REF_REGEX =
  /!\[(?:\\.|[^\\\]])*]\(attachment:\/\/([0-9a-fA-F-]{36})(?:\s+"[^"]*")?\)/g;

export const MEDIA_MIME_TYPES = [
  "video/quicktime",
  "video/mp4",
  "audio/mpeg",
] as const;
export type MediaMimeType = (typeof MEDIA_MIME_TYPES)[number];

export function isMediaMimeType(mimeType: string): mimeType is MediaMimeType {
  return MEDIA_MIME_TYPES.some((mediaMimeType) => mediaMimeType === mimeType);
}

export const MAX_MEDIA_FILE_SIZE_BYTES = 500 * 1024 * 1024;

export const ALLOWED_ATTACHMENT_MIME_TYPES = [
  ...MEDIA_MIME_TYPES,
  ...IMAGE_MIME_TYPES,
  "application/pdf",
  "text/csv",
  "application/json",
  "text/plain",
  "text/markdown",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
] as const;
export type AllowedAttachmentMimeType =
  (typeof ALLOWED_ATTACHMENT_MIME_TYPES)[number];

const ATTACHMENT_FILE_EXTENSIONS: Record<
  AllowedAttachmentMimeType,
  readonly string[]
> = {
  "video/quicktime": [".mov"],
  "video/mp4": [".mp4"],
  "audio/mpeg": [".mp3"],
  "image/jpeg": [".jpg", ".jpeg"],
  "image/png": [".png"],
  "image/gif": [".gif"],
  "image/webp": [".webp"],
  "application/pdf": [".pdf"],
  "text/csv": [".csv"],
  "application/json": [".json"],
  "text/plain": [".txt"],
  "text/markdown": [".md"],
  "application/msword": [".doc"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [
    ".docx",
  ],
  "application/vnd.ms-excel": [".xls"],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [
    ".xlsx",
  ],
};

export const ALLOWED_EXTENSIONS = ALLOWED_ATTACHMENT_MIME_TYPES.flatMap(
  (mimeType) => ATTACHMENT_FILE_EXTENSIONS[mimeType]
).join(",");

export function maxAttachmentSizeBytesForMimeType(mimeType: string): number {
  return isMediaMimeType(mimeType)
    ? MAX_MEDIA_FILE_SIZE_BYTES
    : MAX_ATTACHMENT_FILE_SIZE_BYTES;
}
