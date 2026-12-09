"use client";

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

export const DiscardDraftConfirmCopy = {
  title: "Discard unpublished changes?",
  description:
    "This replaces the draft with the last published version for everyone editing this document. Changes made since it was published will be lost.",
  confirm: "Discard changes",
} as const;

type DiscardDraftConfirmDialogProps = {
  open: boolean;
  onCancel: () => void;
  onConfirm: () => void;
};

export function DiscardDraftConfirmDialog({
  open,
  onCancel,
  onConfirm,
}: Readonly<DiscardDraftConfirmDialogProps>) {
  return (
    <AlertDialog
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          onCancel();
        }
      }}
      open={open}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{DiscardDraftConfirmCopy.title}</AlertDialogTitle>
          <AlertDialogDescription>
            {DiscardDraftConfirmCopy.description}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>
            {DiscardDraftConfirmCopy.confirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
