import { STALE_SESSION_DISPLAY_THRESHOLD_HOURS } from "@repo/api/src/types/session-status";
import { vi } from "vitest";

const AWAITING_AT = new Date("2026-01-01T01:30:00.000Z");
const ENDED_AT = new Date("2026-01-01T02:00:00.000Z");

export type ParityRecord = {
  status: string;
  awaitingInputSince: Date | null;
  sessionEndedAt: Date | null;
  lastActivityAt: Date | null;
  sessionStartedAt: Date | null;
};

export type SessionShape = {
  readonly rawStatus: string;
  readonly awaitingInput: boolean;
  readonly ended: boolean;
  readonly staleAnchor: boolean;
};

export function staleAnchorAt(): Date {
  return new Date(
    Date.now() - (STALE_SESSION_DISPLAY_THRESHOLD_HOURS + 1) * 60 * 60 * 1000
  );
}

export function toRecord(shape: SessionShape): ParityRecord {
  const lastActivityAt = shape.staleAnchor ? staleAnchorAt() : new Date();
  return {
    status: shape.rawStatus,
    awaitingInputSince: shape.awaitingInput ? AWAITING_AT : null,
    sessionEndedAt: resolveShapeEndedAt(shape),
    lastActivityAt,
    sessionStartedAt: shape.staleAnchor ? staleAnchorAt() : new Date(),
  };
}

function resolveShapeEndedAt(shape: SessionShape): Date | null {
  return shape.ended ? ENDED_AT : null;
}

export const PARITY_CLOCK_INSTANT = new Date("2026-06-15T12:00:00.000Z");

export function freezeParityClock(): void {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(PARITY_CLOCK_INSTANT);
}
