"use client";

import type { TraceTextAnchor } from "@repo/api/src/types/comment";
import type { RefObject } from "react";
import { useEffect } from "react";

export type SessionTraceCommentsHost = {
  highlightAnchor: TraceTextAnchor | null;
  jumpToRowRef: RefObject<((row: number) => void) | null>;
  onTraceSelectionChange: (anchor: TraceTextAnchor | null) => void;
  onTraceRowsRenderedChange?: (rendered: boolean) => void;
};

export function usePublishTraceJump(
  host: SessionTraceCommentsHost | undefined,
  jumpToRow: (row: number) => unknown
) {
  const jumpToRowRef = host?.jumpToRowRef;
  useEffect(() => {
    if (!jumpToRowRef) {
      return;
    }
    const jump = (row: number) => {
      jumpToRow(row);
    };
    jumpToRowRef.current = jump;
    return () => {
      if (jumpToRowRef.current === jump) {
        jumpToRowRef.current = null;
      }
    };
  }, [jumpToRow, jumpToRowRef]);
}
