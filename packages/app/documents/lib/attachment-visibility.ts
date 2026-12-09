import {
  AttachmentPurpose,
  buildInlineAttachmentRef,
  extractInlineImageAttachmentIds,
  type FileAttachment,
  INLINE_ATTACHMENT_REF_PREFIX,
} from "@repo/api/src/types/attachment";

export const INLINE_ATTACHMENT_BADGE_LABEL = "Inline";

export function isAttachmentReferencedByContent(
  content: string | undefined,
  attachmentId: string
): boolean {
  return Boolean(content?.includes(buildInlineAttachmentRef(attachmentId)));
}

export function selectListedAttachments(
  attachments: FileAttachment[],
  latestContent: string | undefined
): FileAttachment[] {
  if (!latestContent?.includes(INLINE_ATTACHMENT_REF_PREFIX)) {
    return attachments;
  }

  const renderedIds = new Set(extractInlineImageAttachmentIds(latestContent));
  return attachments.filter(
    (attachment) =>
      attachment.purpose !== AttachmentPurpose.Inline ||
      !renderedIds.has(attachment.id)
  );
}
