import type { DesktopAgentSessionsAckReason } from "@repo/api/src/types/agent-session";
import type { StatusCode } from "@repo/api/src/types/result";

export abstract class DesktopAgentSessionsClientRejectionError extends Error {}

export class HeldRevisionRequiresRowLevelAckError extends DesktopAgentSessionsClientRejectionError {
  constructor() {
    super("held_revision_requires_row_level_ack");
    this.name = "HeldRevisionRequiresRowLevelAckError";
  }
}

export class TokenEventTransportIdentityCollisionError extends DesktopAgentSessionsClientRejectionError {
  constructor() {
    super("token_event_transport_identity_collision");
    this.name = "TokenEventTransportIdentityCollisionError";
  }
}

export class DesktopAgentSessionsSyncError extends Error {
  readonly code: string;

  constructor(reason: StatusCode | DesktopAgentSessionsAckReason) {
    super(String(reason));
    this.name = "DesktopAgentSessionsSyncError";
    this.code = String(reason);
  }
}

export const SessionTimestampField = {
  StartedAt: "startedAt",
  UpdatedAt: "updatedAt",
} as const;
export type SessionTimestampField =
  (typeof SessionTimestampField)[keyof typeof SessionTimestampField];

export class SessionTimestampOutOfRangeError extends Error {
  readonly field: SessionTimestampField;
  readonly value: string;

  constructor(field: SessionTimestampField, value: string) {
    super(`session_timestamp_out_of_range:${field}`);
    this.name = "SessionTimestampOutOfRangeError";
    this.field = field;
    this.value = truncateRefusedTimestamp(value);
  }
}

export const REFUSED_TIMESTAMP_LOG_MAX_CHARS = 64;

function truncateRefusedTimestamp(value: string): string {
  return value.length <= REFUSED_TIMESTAMP_LOG_MAX_CHARS
    ? value
    : value.slice(0, REFUSED_TIMESTAMP_LOG_MAX_CHARS);
}
