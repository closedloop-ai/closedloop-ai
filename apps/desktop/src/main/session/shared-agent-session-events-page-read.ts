import {
  decodeSessionEventCursor,
  type SessionEventCursor,
} from "@repo/api/src/types/agent-session-event-cursor";
import type { AgentSessionEventsPage } from "@repo/api/src/types/agent-session-events-page";
import { SESSION_EVENTS_PAGE_LIMIT_BOUNDS } from "@repo/api/src/types/agent-session-events-page";
import { clampPageLimit } from "@repo/api/src/types/page-limit-bounds";
import type { AgentSessionSyncSource } from "../agent-sync/agent-session-sync-source.js";
import { coerceNonEmptyString } from "./shared-agent-sessions-query.js";

export async function getSharedAgentSessionEventsPage(
  source: AgentSessionSyncSource | null | undefined,
  request: Record<string, unknown>
): Promise<AgentSessionEventsPage | null> {
  const coerced = coerceEventsPageRequest(request);
  if (coerced === null) {
    return null;
  }
  if (!source?.loadSessionEventPage) {
    return null;
  }
  const page = await source.loadSessionEventPage({
    sessionId: coerced.sessionId,
    ...(coerced.after ? { after: coerced.after } : {}),
    limit: coerced.limit,
  });
  return page ?? null;
}

type CoercedEventsPageRequest = {
  sessionId: string;
  after?: SessionEventCursor;
  limit: number;
};

function coerceEventsPageRequest(
  record: Record<string, unknown>
): CoercedEventsPageRequest | null {
  const sessionId = coerceNonEmptyString(record.id);
  if (sessionId === null) {
    return null;
  }
  const rawLimit = typeof record.limit === "number" ? record.limit : undefined;
  const limit = clampPageLimit(rawLimit, SESSION_EVENTS_PAGE_LIMIT_BOUNDS);
  if (record.cursor === undefined || record.cursor === null) {
    return { sessionId, limit };
  }
  const after = decodeSessionEventCursor(
    typeof record.cursor === "string" ? record.cursor : null
  );
  if (after === null) {
    return null;
  }
  return { sessionId, after, limit };
}
