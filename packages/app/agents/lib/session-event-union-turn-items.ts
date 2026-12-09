/**
 * ISS-9857: the trace rows for a session whose detail prefix was extended by
 * one or more event pages (`GET /agent-sessions/[id]/events` or the desktop's
 * IPC twin).
 *
 * Pages are NOT appended after `session.turnItems`. The producer's projection
 * already interleaves `metadata.messages` rows and one subagent row per
 * `session.agents` entry, whose timestamps run PAST the last prefix event — an
 * append would paint a t=150 tool row below a t=200 prompt and mint a fresh
 * subagent card per page. So the union of prefix + pages goes through the SAME
 * two projectors the producers ran (`@repo/lib/sessions`), once, with the same
 * metadata, agents and token usage. The result is what the producer would
 * have served had its read never hit the ceiling.
 *
 * ISS-14591: cost is attributed only once the walk is exhausted. Until then a
 * turn whose next item is still unread would price spend that belongs to rows
 * not yet on screen (ISS-5075), so every turn waits for the whole stream.
 */

import type {
  AgentSessionDetail,
  SyncedAgentSessionEvent,
  TokenEventCostPoint,
  TurnItem,
} from "@repo/api/src/types/agent-session";
import type { TranscriptActorContext } from "@repo/app/shared/lib/session-trace/transcript-turn-items";
import { projectAgentSessionTurnItemsFromEvents } from "@repo/lib/sessions/agent-session-detail-projection";

export function resolveProjectedActorIdentity(
  turnItems: readonly TurnItem[] | undefined,
  fallback: { sessionId: string; humanName: string | null }
): { sessionId: string; humanName: string | null } {
  let sessionId: string | undefined;
  let humanName: string | null | undefined;
  for (const item of turnItems ?? []) {
    if (!("actor" in item)) {
      continue;
    }
    if (sessionId === undefined && item.actor.sessionId) {
      sessionId = item.actor.sessionId;
    }
    if (humanName === undefined && item.actor.human !== null) {
      humanName = item.actor.human;
    }
    if (sessionId !== undefined && humanName !== undefined) {
      break;
    }
  }
  return {
    sessionId: sessionId ?? fallback.sessionId,
    humanName: humanName ?? fallback.humanName,
  };
}

export function buildTurnItemsFromEventUnion(input: {
  session: AgentSessionDetail;
  pageEvents: readonly SyncedAgentSessionEvent[];
  /** Every landed page's `tokenEventCostBuckets`, in page order. */
  pageTokenEventCostBuckets?: readonly TokenEventCostPoint[];
  context: TranscriptActorContext;
  eventsTruncated?: true;
}): TurnItem[] {
  const { session, pageEvents, context, eventsTruncated } = input;
  const identity = resolveProjectedActorIdentity(session.turnItems, {
    sessionId: session.id,
    humanName: context.humanActor.name,
  });
  const events = [...session.events, ...pageEvents];
  return projectAgentSessionTurnItemsFromEvents({
    sessionId: identity.sessionId,
    harness: context.harness,
    primaryModel: context.primaryModel,
    humanActor: { name: identity.humanName, color: context.humanActor.color },
    agents: session.agents,
    events,
    metadata: session.metadata,
    tokenUsageByModel: session.tokenUsageByModel,
    ...(eventsTruncated
      ? { eventsTruncated }
      : {
          tokenEvents: [
            ...(session.tokenEventCostPoints ?? []),
            ...(session.tokenEventCostBuckets ?? []),
            ...(input.pageTokenEventCostBuckets ?? []),
          ],
        }),
  });
}
