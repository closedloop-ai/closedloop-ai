"use client";

import type {
  AgentSessionDetail,
  TurnItem,
} from "@repo/api/src/types/agent-session";
import type { BasicUser } from "@repo/api/src/types/user";
import type { ParsedTranscriptSession } from "@repo/app/shared/lib/session-trace/parsed-transcript";
import {
  buildTranscriptProjection,
  type TranscriptActorContext,
  type TranscriptNoticePosition,
} from "@repo/app/shared/lib/session-trace/transcript-turn-items";
import { useMemo } from "react";
import { getUserDisplayName } from "../../shared/lib/user-utils";
import {
  humanActorColor,
  withAuthorityHumanActorColor,
} from "../lib/trace-human-actor-color";

export function useTranscriptTraceItems(input: {
  session: AgentSessionDetail;
  fallbackItems: readonly TurnItem[] | undefined;
  parsedSession: ParsedTranscriptSession | null | undefined;
}): {
  context: TranscriptActorContext;
  projectedItems: readonly TurnItem[] | undefined;
  cloudItems: TurnItem[] | undefined;
  humanUser: BasicUser | null;
  notices: readonly TranscriptNoticePosition[];
} {
  const { session, fallbackItems, parsedSession } = input;
  const actor =
    session.createdBy === undefined ? session.user : session.createdBy;
  const humanActor = useMemo(
    () => ({
      name: actor ? getUserDisplayName(actor) : "You",
      color: humanActorColor(Boolean(actor)),
    }),
    [actor]
  );
  const context = useMemo(
    () => ({
      harness: session.harness,
      primaryModel: session.primaryModel ?? session.model,
      humanActor,
    }),
    [session.harness, session.primaryModel, session.model, humanActor]
  );
  const projectedItems = useMemo(
    () => withAuthorityHumanActorColor(fallbackItems, humanActor.color),
    [fallbackItems, humanActor.color]
  );
  const projection = useMemo(
    () =>
      parsedSession
        ? buildTranscriptProjection(parsedSession, context)
        : undefined,
    [parsedSession, context]
  );
  return {
    context,
    projectedItems,
    cloudItems: projection?.items,
    notices: projection?.notices ?? [],
    humanUser: actor ?? null,
  };
}
