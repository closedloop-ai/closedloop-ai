"use client";

import type { FileAttachment } from "@repo/api/src/types/attachment";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@repo/design-system/components/ui/alert-dialog";

type ReferencedAttachmentDeleteDialogProps = {
  target: FileAttachment | null;
  onCancel: () => void;
  onConfirm: () => void;
};

export function ReferencedAttachmentDeleteDialog({
  target,
  onCancel,
  onConfirm,
}: Readonly<ReferencedAttachmentDeleteDialogProps>) {
  return (
    <AlertDialog
      onOpenChange={(open) => {
        if (!open) {
          onCancel();
        }
      }}
      open={!!target}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete referenced attachment?</AlertDialogTitle>
          <AlertDialogDescription>
            This attachment is referenced by the latest document content.
            Deleting it can leave a broken inline image.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>
            Delete attachment
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
