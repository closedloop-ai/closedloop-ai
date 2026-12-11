"use client";

import { Button } from "@repo/design-system/components/ui/button";
import { useState } from "react";
import { DiscardDraftConfirmDialog } from "./discard-draft-confirm-dialog";

type VersionActionsToolbarProps = {
  canRestoreVersion?: boolean;
  confirmRestore?: boolean;
  onRestoreVersion: () => void;
  isRestoring?: boolean;
  canSaveVersion?: boolean;
  hasUnsavedChanges?: boolean;
  onSaveVersion: () => void;
  isSaving?: boolean;
};

export function VersionActionsToolbar({
  canRestoreVersion = false,
  confirmRestore = false,
  onRestoreVersion,
  isRestoring = false,
  canSaveVersion = true,
  hasUnsavedChanges = true,
  onSaveVersion,
  isSaving = false,
}: Readonly<VersionActionsToolbarProps>) {
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  return (
    <>
      <Button
        disabled={!canRestoreVersion || isRestoring}
        onClick={
          confirmRestore ? () => setIsConfirmOpen(true) : onRestoreVersion
        }
        size="sm"
        variant="outline"
      >
        Restore Version
      </Button>
      <DiscardDraftConfirmDialog
        onCancel={() => setIsConfirmOpen(false)}
        onConfirm={() => {
          setIsConfirmOpen(false);
          onRestoreVersion();
        }}
        open={isConfirmOpen}
      />
      {canSaveVersion ? (
        <PublishVersionButton
          hasUnsavedChanges={hasUnsavedChanges}
          isSaving={isSaving}
          onSaveVersion={onSaveVersion}
        />
      ) : null}
    </>
  );
}

export function PublishVersionButton({
  hasUnsavedChanges = true,
  isSaving = false,
  onSaveVersion,
}: Readonly<
  Pick<
    VersionActionsToolbarProps,
    "hasUnsavedChanges" | "isSaving" | "onSaveVersion"
  >
>) {
  return (
    <Button
      disabled={isSaving || !hasUnsavedChanges}
      onClick={onSaveVersion}
      size="sm"
      variant="default"
    >
      {isSaving ? "Publishing..." : "Publish"}
    </Button>
  );
}
