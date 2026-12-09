import type { CreateInlineImageAttachmentErrorCode } from "@repo/api/src/types/attachment";

export type CreateInlineImageAttachmentError = {
  code: CreateInlineImageAttachmentErrorCode;
  actualBytes?: number;
  budgetBytes?: number;
  maxBytes?: number;
  usedBytes?: number;
  retryAfterSeconds?: number;
};
