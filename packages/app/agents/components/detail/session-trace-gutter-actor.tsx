"use client";

import type { TurnActor } from "@repo/api/src/types/agent-session";
import type { BasicUser } from "@repo/api/src/types/user";
import type { GutterActorRenderer } from "@repo/app/shared/components/session-trace/trace-row-contract";
import { TraceActorAvatar } from "@repo/app/shared/components/sessions-timeline/trace-actor-avatar";
import { useCallback } from "react";

export function sessionTraceGutterActor(
  actor: TurnActor,
  humanResolved: boolean
): TurnActor {
  if (actor.human == null || humanResolved) {
    return actor;
  }
  return { ...actor, harness: null, human: null, name: null };
}

export function useSessionTraceGutterActor(
  humanUser: BasicUser | null
): GutterActorRenderer {
  const humanResolved = humanUser != null;
  const humanImageUrl = humanUser?.avatarUrl ?? null;
  return useCallback(
    (actor: TurnActor) => {
      const shown = sessionTraceGutterActor(actor, humanResolved);
      return (
        <TraceActorAvatar
          actor={shown}
          imageUrl={shown.human == null ? null : humanImageUrl}
        />
      );
    },
    [humanResolved, humanImageUrl]
  );
}
