"use client";

import { useCallback, useState } from "react";

export function useEditorChrome() {
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [showMoveDialog, setShowMoveDialog] = useState(false);

  const openDeleteDialog = useCallback(() => setShowDeleteDialog(true), []);
  const closeDeleteDialog = useCallback(() => setShowDeleteDialog(false), []);
  const openMoveDialog = useCallback(() => setShowMoveDialog(true), []);
  const closeMoveDialog = useCallback(() => setShowMoveDialog(false), []);

  return {
    showDeleteDialog,
    setShowDeleteDialog,
    openDeleteDialog,
    closeDeleteDialog,
    showMoveDialog,
    setShowMoveDialog,
    openMoveDialog,
    closeMoveDialog,
  };
}
