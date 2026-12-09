"use client";

import { useCallback, useEffect, useRef } from "react";

export function useAnchorRevealWhenEditorReady(
  isEditorReady: boolean
): (reveal: () => void) => void {
  const isEditorReadyRef = useRef(isEditorReady);
  const pendingRevealRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    isEditorReadyRef.current = isEditorReady;
    if (!isEditorReady) {
      return;
    }
    const pendingReveal = pendingRevealRef.current;
    if (pendingReveal !== null) {
      pendingRevealRef.current = null;
      pendingReveal();
    }
  }, [isEditorReady]);

  return useCallback((reveal: () => void) => {
    if (isEditorReadyRef.current) {
      pendingRevealRef.current = null;
      reveal();
      return;
    }
    pendingRevealRef.current = reveal;
  }, []);
}
