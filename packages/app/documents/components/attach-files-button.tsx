"use client";

import { ALLOWED_EXTENSIONS } from "@repo/api/src/types/attachment";
import {
  useDeleteAttachment,
  useRequestAttachmentUpload,
} from "@repo/app/documents/hooks/use-attachments";
import { ATTACH_FILES_LABEL } from "@repo/app/shared/lib/attach-files-label";
import { attachmentTooLargeMessage } from "@repo/app/shared/lib/attachment-size-limit";
import { uploadToS3 } from "@repo/app/shared/lib/s3-upload";
import { Button } from "@repo/design-system/components/ui/button";
import { toast } from "@repo/design-system/components/ui/sonner";
import { Loader2Icon, PaperclipIcon } from "lucide-react";
import { useRef, useState } from "react";

type AttachFilesButtonProps = {
  documentId: string;
  onFileSelected?: (file: File) => void;
};

export function AttachFilesButton({
  documentId,
  onFileSelected,
}: Readonly<AttachFilesButtonProps>) {
  const [isUploading, setIsUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const requestUpload = useRequestAttachmentUpload();
  const deleteAttachment = useDeleteAttachment(documentId, {
    suppressDefaultErrorToast: true,
  });

  function resetFileInput() {
    setIsUploading(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    const tooLarge = attachmentTooLargeMessage(file);
    if (tooLarge) {
      toast.error(tooLarge);
      resetFileInput();
      return;
    }

    if (onFileSelected) {
      onFileSelected(file);
      resetFileInput();
      return;
    }

    setIsUploading(true);
    requestUpload.mutate(
      {
        documentId,
        filename: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
      },
      {
        onSuccess: ({ attachmentId, uploadUrl }) => {
          uploadToS3(uploadUrl, file, file.type)
            .catch((uploadError) => {
              toast.error(
                uploadError instanceof Error
                  ? uploadError.message
                  : "Upload failed"
              );
              deleteAttachment.mutate(attachmentId);
            })
            .finally(resetFileInput);
        },
        onError: resetFileInput,
      }
    );
  }

  const icon = isUploading ? (
    <Loader2Icon className="h-4 w-4 animate-spin" />
  ) : (
    <PaperclipIcon className="h-4 w-4" />
  );

  return (
    <>
      <input
        accept={ALLOWED_EXTENSIONS}
        className="hidden"
        onChange={handleFileChange}
        ref={fileInputRef}
        type="file"
      />
      <Button
        className="gap-1.5"
        disabled={isUploading}
        onClick={() => fileInputRef.current?.click()}
        size="sm"
        variant="outline"
      >
        {icon}
        {ATTACH_FILES_LABEL}
      </Button>
    </>
  );
}
