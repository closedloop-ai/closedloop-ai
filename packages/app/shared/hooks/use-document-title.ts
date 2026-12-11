"use client";

import { useEffect } from "react";

export const DOCUMENT_TITLE_SUFFIX = "Closedloop.ai";

export function useDocumentTitle(title: string | null): void {
  useEffect(() => {
    if (title === null || typeof globalThis.document === "undefined") {
      return;
    }
    const previous = globalThis.document.title;
    globalThis.document.title = `${title} | ${DOCUMENT_TITLE_SUFFIX}`;
    return () => {
      globalThis.document.title = previous;
    };
  }, [title]);
}
