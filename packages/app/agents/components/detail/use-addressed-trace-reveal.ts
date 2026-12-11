"use client";

import type { TraceTextAnchor } from "@repo/api/src/types/comment";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { useQuery } from "@tanstack/react-query";
import type { RefObject } from "react";
import { useEffect, useRef } from "react";
import { useHttpCommentsDataSource } from "../../../shared/comments/use-artifact-comments";

export function useAddressedTraceReveal({
  threadId,
  enabled,
  traceRowsRendered,
  traceJump,
  onReveal,
}: {
  threadId: string | null | undefined;
  enabled: boolean;
  traceRowsRendered: boolean;
  traceJump: RefObject<((row: number) => void) | null>;
  onReveal: (anchor: TraceTextAnchor) => void;
}): void {
  const source = useHttpCommentsDataSource();
  const wanted = enabled && Boolean(threadId);
  const thread = useQuery({
    queryKey: ["session-addressed-thread", threadId],
    enabled: wanted,
    queryFn: ({ signal }) => source.getThread(threadId ?? "", { signal }),
  });
  const handled = useRef<string | null>(null);
  const anchor = thread.data?.anchor;
  useEffect(() => {
    if (
      !(wanted && traceRowsRendered && threadId) ||
      handled.current === threadId ||
      anchor?.kind !== CommentAnchorKind.Trace
    ) {
      return;
    }
    const jump = traceJump.current;
    if (!jump) {
      return;
    }
    handled.current = threadId;
    const { kind: _kind, ...traceAnchor } = anchor;
    jump(traceAnchor.row);
    onReveal(traceAnchor);
  }, [wanted, traceRowsRendered, threadId, anchor, traceJump, onReveal]);
}
