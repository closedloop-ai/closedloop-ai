import type {
  AgentSessionDetail,
  SyncedAgentSessionEvent,
} from "@repo/api/src/types/agent-session";
import type {
  AgentStatus,
  EventFilterSelection,
  SessionEvent,
  SessionEventFacets,
  SessionEventGroup,
} from "@repo/app/agents/lib/session-types";
import { ensureDate } from "@repo/app/shared/lib/date-utils";
import {
  formatLocalCalendarGroupTitle,
  getLocalCalendarDateKey,
} from "./session-datetime-format";

export function buildEventData(
  session: AgentSessionDetail,
  agentNames: Map<string, string>
): {
  facets: SessionEventFacets;
  groups: SessionEventGroup[];
  activeFilters: EventFilterSelection;
} {
  const decorated = session.events
    .map((event) => decorateSessionEvent(event, session.id, agentNames))
    .sort((left, right) => right.sortKey - left.sortKey);

  const events: SessionEvent[] = [];
  const grouped = new Map<string, SessionEventGroup>();
  for (const entry of decorated) {
    events.push(entry.event);
    const bucket = grouped.get(entry.groupKey);
    if (bucket) {
      bucket.events.push(entry.event);
    } else {
      grouped.set(entry.groupKey, {
        id: entry.groupKey,
        title: formatLocalCalendarGroupTitle(entry.createdAtDate),
        events: [entry.event],
      });
    }
  }

  const groups = [...grouped.values()];

  return {
    facets: {
      statuses: [...new Set(events.map((event) => event.status))],
      eventTypes: [...new Set(events.map((event) => event.eventType))],
      toolNames: [
        ...new Set(
          events.map((event) => event.toolName).filter(Boolean) as string[]
        ),
      ],
      agents: [...agentNames.entries()].map(([id, label]) => ({ id, label })),
    },
    groups,
    activeFilters: {
      query: "",
      statuses: [],
      eventTypes: [],
      toolNames: [],
      agents: [],
    },
  };
}

export function normalizeEventStatus(
  event: SyncedAgentSessionEvent
): AgentStatus {
  const eventType = event.eventType.toLowerCase();
  if (eventType.includes("error") || eventType.includes("fail")) {
    return "error";
  }
  if (
    eventType.includes("complete") ||
    eventType.includes("success") ||
    eventType.includes("finish")
  ) {
    return "completed";
  }
  if (eventType.includes("wait") || eventType.includes("queued")) {
    return "waiting";
  }
  return "working";
}

type DecoratedSessionEvent = {
  event: SessionEvent;
  createdAtDate: Date | null;
  groupKey: string;
  sortKey: number;
};

function decorateSessionEvent(
  event: SyncedAgentSessionEvent,
  sessionId: string,
  agentNames: Map<string, string>
): DecoratedSessionEvent {
  const parsed = ensureDate(event.createdAt);
  const createdAt = parsed && Number.isFinite(parsed.getTime()) ? parsed : null;
  return {
    event: {
      id: event.externalEventId,
      sessionId,
      agentId: event.agentExternalId,
      agentLabel: event.agentExternalId
        ? (agentNames.get(event.agentExternalId) ?? event.agentExternalId)
        : null,
      eventType: event.eventType,
      status: normalizeEventStatus(event),
      toolName: event.toolName,
      title: event.toolName ?? event.eventType,
      summary: event.summary,
      createdAt: createdAt ? createdAt.toISOString() : "Unknown",
      metadata: event.toolName
        ? [{ label: "Tool", value: event.toolName }]
        : undefined,
    },
    createdAtDate: createdAt,
    groupKey: getLocalCalendarDateKey(createdAt),
    sortKey: createdAt ? createdAt.getTime() : 0,
  };
}
