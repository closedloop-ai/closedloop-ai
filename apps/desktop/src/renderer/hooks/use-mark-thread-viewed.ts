import { useEffect, useRef } from "react";

export function useMarkThreadViewed(
  sessionId: string,
  markViewed: MarkThreadViewed = markThreadViewedOverIpc
): void {
  const markRef = useRef(markViewed);
  markRef.current = markViewed;
  const sentForRef = useRef<string | null>(null);
  useEffect(() => {
    if (sentForRef.current === sessionId) {
      return;
    }
    sentForRef.current = sessionId;
    markRef.current(sessionId);
  }, [sessionId]);
}

export type MarkThreadViewed = (sessionId: string) => void;

function markThreadViewedOverIpc(sessionId: string): void {
  try {
    window.desktopApi.db.markSessionViewed(sessionId).catch(() => undefined);
  } catch {}
}
