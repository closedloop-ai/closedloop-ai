import { SessionDateWindowField } from "../../shared/session-date-window-contract.js";
import { sessionStartedAtFloor } from "../database/session-timestamp-form.js";
import { parseNullableSessionDate } from "../session/session-instant.js";
import type { SyncedAgentSession } from "./agent-session-sync-contract.js";

export const SESSION_EPOCH_TIMESTAMP = "1970-01-01T00:00:00.000Z";

export const SESSION_STARTED_AT_TS_EXPR = `(CASE WHEN s.started_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*' THEN s.started_at ELSE '${SESSION_EPOCH_TIMESTAMP}' END)`;

export const SESSION_LAST_ACTIVITY_AT_TS_EXPR = "s.last_activity_at";

export function sessionDateWindowTsExpr(field: SessionDateWindowField): string {
  if (field === SessionDateWindowField.LastActivity) {
    return SESSION_LAST_ACTIVITY_AT_TS_EXPR;
  }
  return SESSION_STARTED_AT_TS_EXPR;
}

export function sessionDateWindowNotNullSql(
  field: SessionDateWindowField
): string {
  if (field === SessionDateWindowField.LastActivity) {
    return "s.last_activity_at IS NOT NULL";
  }
  return "s.started_at IS NOT NULL";
}

export function sessionDateWindowValue(
  session: Pick<SyncedAgentSession, "startedAt" | "lastActivityAt">,
  field: SessionDateWindowField
): string {
  if (field === SessionDateWindowField.LastActivity) {
    return session.lastActivityAt ?? session.startedAt;
  }
  return session.startedAt;
}

export function resolveSessionLastActivityAt(
  storedLastActivityAt: string | null | undefined,
  derivedLastActivityAt: string | null
): string | null {
  if (
    !(storedLastActivityAt && Number.isFinite(Date.parse(storedLastActivityAt)))
  ) {
    return derivedLastActivityAt;
  }
  return storedLastActivityAt;
}

export function deriveSessionLastActivityAt(
  startedAt: string | null,
  eventRows: readonly { created_at: string | null }[]
): string | null {
  const accumulator = createSessionLastActivityAccumulator(startedAt);
  for (const eventRow of eventRows) {
    accumulator.push(eventRow.created_at);
  }
  return accumulator.finish();
}

function flooredStartedAtEpoch(startedAt: string | null): number {
  const floored = sessionStartedAtFloor(startedAt);
  return floored === startedAt ? new Date(floored).getTime() : 0;
}

export function createSessionLastActivityAccumulator(startedAt: string | null) {
  let lastActivityAt = startedAt;
  let lastActivityEpoch = flooredStartedAtEpoch(startedAt);
  return {
    push(createdAt: string | null): void {
      const eventEpoch = parseNullableSessionDate(createdAt)?.getTime();
      if (eventEpoch !== undefined && eventEpoch > lastActivityEpoch) {
        lastActivityAt = createdAt;
        lastActivityEpoch = eventEpoch;
      }
    },
    finish(): string | null {
      return lastActivityAt;
    },
  };
}
