"use client";

import type { FileAttachment } from "@repo/api/src/types/attachment";
import { AttachmentList } from "@repo/app/documents/components/attachment-list";
import { ReferencedAttachmentDeleteDialog } from "@repo/app/documents/components/referenced-attachment-delete-dialog";
import {
  useDeleteAttachment,
  useDocumentAttachments,
  useDownloadAttachment,
} from "@repo/app/documents/hooks/use-attachments";
import {
  isAttachmentReferencedByContent,
  selectListedAttachments,
} from "@repo/app/documents/lib/attachment-visibility";
import { useState } from "react";

type AttachmentsRowProps = {
  documentId: string;
  active?: boolean;
  latestContent?: string;
  renderedContent?: string;
  className?: string;
};

export function AttachmentsRow({
  documentId,
  active = true,
  latestContent,
  renderedContent,
  className,
}: Readonly<AttachmentsRowProps>) {
  const { data: attachments = [] } = useDocumentAttachments(documentId, {
    enabled: active,
  });
  const deleteAttachment = useDeleteAttachment(documentId);
  const downloadAttachment = useDownloadAttachment();

  return (
    <AttachmentsRowView
      attachments={attachments}
      className={className}
      latestContent={latestContent}
      onDelete={(attachment) => deleteAttachment.mutate(attachment.id)}
      onDownload={(attachment) =>
        downloadAttachment.mutate({
          documentId,
          attachmentId: attachment.id,
        })
      }
      renderedContent={renderedContent}
    />
  );
}

type AttachmentsRowViewProps = Pick<
  AttachmentsRowProps,
  "latestContent" | "renderedContent" | "className"
> & {
  attachments: FileAttachment[];
  onDelete: (attachment: FileAttachment) => void;
  onDownload: (attachment: FileAttachment) => void;
};

export function AttachmentsRowView({
  attachments,
  latestContent,
  renderedContent,
  className,
  onDelete,
  onDownload,
}: Readonly<AttachmentsRowViewProps>) {
  const [referencedDeleteTarget, setReferencedDeleteTarget] =
    useState<FileAttachment | null>(null);

  const handleDelete = (attachment: FileAttachment) => {
    if (isAttachmentReferencedByContent(latestContent, attachment.id)) {
      setReferencedDeleteTarget(attachment);
      return;
    }
    onDelete(attachment);
  };

  const handleConfirmReferencedDelete = () => {
    if (referencedDeleteTarget) {
      onDelete(referencedDeleteTarget);
      setReferencedDeleteTarget(null);
    }
  };

  const listedAttachments = selectListedAttachments(
    attachments,
    renderedContent ?? latestContent
  );

  if (listedAttachments.length === 0) {
    return null;
  }

  return (
    <>
      <AttachmentList
        attachments={listedAttachments}
        className={className}
        onDelete={handleDelete}
        onDownload={onDownload}
      />
      <ReferencedAttachmentDeleteDialog
        onCancel={() => setReferencedDeleteTarget(null)}
        onConfirm={handleConfirmReferencedDelete}
        target={referencedDeleteTarget}
      />
    </>
  );
}
