"use client";

import type { TiptapEditor } from "@repo/rich-text";
import { useEffect, useRef } from "react";

type UseInlineEditModeConfig = {
  readOnly: boolean;
  editor?: TiptapEditor | null;
  isEditorReady: boolean;
  focusOnOpen?: boolean;
};

export function useInlineEditMode({
  readOnly,
  editor,
  isEditorReady,
  focusOnOpen = false,
}: UseInlineEditModeConfig) {
  const isEditing = !readOnly;
  const hasFocusedRef = useRef(false);

  useEffect(() => {
    if (
      !(focusOnOpen && isEditing && editor && isEditorReady) ||
      editor.isDestroyed ||
      hasFocusedRef.current
    ) {
      return;
    }
    editor.commands.focus("end");
    hasFocusedRef.current = true;
  }, [focusOnOpen, isEditing, editor, isEditorReady]);

  return { isEditing };
}
