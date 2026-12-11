"use client";

import { Button } from "@repo/design-system/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/design-system/components/ui/dialog";
import { Input } from "@repo/design-system/components/ui/input";
import { Label } from "@repo/design-system/components/ui/label";
import { LoaderIcon } from "lucide-react";
import type { FormEvent, ReactNode } from "react";

export type NewDocumentDialogShellProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDismiss: () => void;
  title: string;
  onTitleChange: (title: string) => void;
  onSubmit: (event: FormEvent) => void;
  isSaving: boolean;
  submitLabel: string;
  failure?: ReactNode;
  failureId?: string;
};

export function NewDocumentDialogShell({
  open,
  onOpenChange,
  onDismiss,
  title,
  onTitleChange,
  onSubmit,
  isSaving,
  submitLabel,
  failure,
  failureId,
}: Readonly<NewDocumentDialogShellProps>) {
  const canSubmit = title.trim() !== "";

  return (
    <Dialog
      onOpenChange={(newOpen) => {
        if (newOpen) {
          onOpenChange(true);
        } else if (!isSaving) {
          onDismiss();
        }
      }}
      open={open}
    >
      <DialogContent
        className="sm:max-w-[500px]"
        onEscapeKeyDown={(event) => {
          if (isSaving) {
            event.preventDefault();
          }
        }}
        onInteractOutside={(event) => {
          if (isSaving) {
            event.preventDefault();
          }
        }}
      >
        <form onSubmit={onSubmit}>
          <DialogHeader>
            <DialogTitle>Create Document</DialogTitle>
            <DialogDescription className="sr-only">
              Create a new org-level document. No project is required.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            {failure}

            <div className="space-y-2">
              <Label
                className="font-normal text-muted-foreground text-xs"
                htmlFor="new-document-title"
              >
                Title<span className="text-destructive">*</span>
              </Label>
              <Input
                aria-describedby={failureId}
                autoFocus
                id="new-document-title"
                onChange={(event) => onTitleChange(event.target.value)}
                placeholder="Enter document title"
                value={title}
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              disabled={isSaving}
              onClick={onDismiss}
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
            <Button disabled={!canSubmit || isSaving} type="submit">
              {isSaving ? (
                <>
                  <LoaderIcon className="h-4 w-4 animate-spin" />
                  Creating...
                </>
              ) : (
                submitLabel
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
