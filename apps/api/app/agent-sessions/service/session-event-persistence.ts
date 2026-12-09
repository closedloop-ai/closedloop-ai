import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import { POSTGRES_MAX_ACCEPTED_VERBATIM_BIND_PARAMETERS } from "@/lib/postgres-bind-parameters";
import type { AgentSessionUpsertTx } from "./records";

export const AGENT_SESSION_EVENT_BIND_PARAMETERS_PER_ROW = 6;

export const AGENT_SESSION_EVENT_INSERT_CHUNK_SIZE = Math.max(
  1,
  Math.floor(
    POSTGRES_MAX_ACCEPTED_VERBATIM_BIND_PARAMETERS /
      AGENT_SESSION_EVENT_BIND_PARAMETERS_PER_ROW /
      2
  )
);

const INSERT_EVENTS_SQL_PREFIX = `INSERT INTO "agent_session_events" ("id", "agent_session_id", "external_event_id", "agent_external_id", "event_type", "tool_name", "event_created_at") VALUES `;

const INSERT_EVENTS_SQL_SUFFIX = ` ON CONFLICT ("agent_session_id", "external_event_id") DO UPDATE SET "agent_external_id" = EXCLUDED."agent_external_id", "event_type" = EXCLUDED."event_type", "tool_name" = EXCLUDED."tool_name", "event_created_at" = EXCLUDED."event_created_at" WHERE ("agent_session_events"."agent_external_id", "agent_session_events"."event_type", "agent_session_events"."tool_name", "agent_session_events"."event_created_at") IS DISTINCT FROM (EXCLUDED."agent_external_id", EXCLUDED."event_type", EXCLUDED."tool_name", EXCLUDED."event_created_at")`;

export async function persistSessionEventRows(
  tx: AgentSessionUpsertTx,
  artifactId: string,
  sessionEvents: SyncedAgentSession["events"]
): Promise<void> {
  const events = dedupeEventsByExternalId(sessionEvents);
  for (
    let start = 0;
    start < events.length;
    start += AGENT_SESSION_EVENT_INSERT_CHUNK_SIZE
  ) {
    const chunk = events.slice(
      start,
      start + AGENT_SESSION_EVENT_INSERT_CHUNK_SIZE
    );
    const rowPlaceholders = chunk
      .map((_, index) => {
        const base = index * AGENT_SESSION_EVENT_BIND_PARAMETERS_PER_ROW;
        return `(gen_random_uuid(), $${base + 1}::uuid, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}::timestamp)`;
      })
      .join(", ");
    await tx.$executeRawUnsafe(
      `${INSERT_EVENTS_SQL_PREFIX}${rowPlaceholders}${INSERT_EVENTS_SQL_SUFFIX}`,
      ...chunk.flatMap((event) => [
        artifactId,
        event.externalEventId,
        event.agentExternalId ?? null,
        event.eventType,
        event.toolName ?? null,
        new Date(event.createdAt),
      ])
    );
  }
}

function dedupeEventsByExternalId(
  events: SyncedAgentSession["events"]
): SyncedAgentSession["events"] {
  if (events.length < 2) {
    return events;
  }
  const byExternalId = new Map<string, SyncedAgentSession["events"][number]>();
  for (const event of events) {
    byExternalId.set(event.externalEventId, event);
  }
  return byExternalId.size === events.length
    ? events
    : [...byExternalId.values()];
}
