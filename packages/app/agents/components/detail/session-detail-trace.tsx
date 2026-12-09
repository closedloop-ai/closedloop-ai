"use client";

import {
  SessionTrace,
  type SessionTraceBaseProps,
} from "@repo/app/shared/components/session-trace/trace";
import type { TraceCommentDraft } from "@repo/app/shared/components/session-trace/trace-comments";
import type { SessionTraceHandle } from "@repo/app/shared/components/session-trace/trace-contract";
import { OrgMentionComposer } from "@repo/app/users/components/org-mention-composer";
import { forwardRef } from "react";

export type SessionDetailTraceProps = SessionTraceBaseProps & {
  onSubmitTraceComment?: (draft: TraceCommentDraft) => void;
};

export const SessionDetailTrace = forwardRef<
  SessionTraceHandle,
  SessionDetailTraceProps
>(function SessionDetailTrace({ onSubmitTraceComment, ...props }, ref) {
  return onSubmitTraceComment ? (
    <SessionTrace
      {...props}
      mentionComposer={OrgMentionComposer}
      onSubmitTraceComment={onSubmitTraceComment}
      ref={ref}
    />
  ) : (
    <SessionTrace {...props} ref={ref} />
  );
});
