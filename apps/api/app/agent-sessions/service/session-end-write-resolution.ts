import type { SessionStatus } from "@repo/api/src/types/session-status";
import {
  didDropContradictorySessionEnd,
  didRefuseImplausibleSessionEnd,
  resolveSessionEndForStatus,
} from "./field-regression-guards";

export function resolveSessionEndWrites(params: {
  resolvedSessionEndedAt: Date | null;
  incomingSessionEndedAt: Date | null;
  guardedStatus: SessionStatus;
  incomingStatus: SessionStatus;
}): { create: Date | null; update: Date | null } {
  return {
    update: resolveSessionEndForStatus(
      params.resolvedSessionEndedAt,
      params.guardedStatus
    ),
    create: resolveSessionEndForStatus(
      params.incomingSessionEndedAt,
      params.incomingStatus
    ),
  };
}

export function didRefusePayloadSessionEnd(params: {
  payloadSessionEndedAt: Date | null;
  storableSessionEndedAt: Date | null;
  committedSessionEndedAt: Date | null;
}): boolean {
  return (
    didRefuseImplausibleSessionEnd(
      params.payloadSessionEndedAt,
      params.storableSessionEndedAt
    ) ||
    didDropContradictorySessionEnd(
      params.payloadSessionEndedAt,
      params.committedSessionEndedAt
    )
  );
}
