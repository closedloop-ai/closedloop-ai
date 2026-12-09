"use client";

import {
  AvatarFallback,
  avatarInitial,
} from "@repo/design-system/components/ui/avatar";
import type { SessionActorEntry } from "./session-actor-colors";
import { type SessionTraceProps, SessionTraceView } from "./session-trace-view";
import "./session-trace.css";

export type { TraceCommentAnchor } from "./trace-spans";

export function SessionTrace(props: SessionTraceProps) {
  return (
    <SessionTraceView {...props} renderAvatarFallback={renderAvatarFallback} />
  );
}

function renderAvatarFallback(actor: SessionActorEntry, human: boolean) {
  return (
    <AvatarFallback className="text-xs">
      {human
        ? avatarInitial(actor.initials) || avatarInitial(actor.name, "?")
        : "AI"}
    </AvatarFallback>
  );
}
