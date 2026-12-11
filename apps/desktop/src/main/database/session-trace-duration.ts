import { computeSessionTiming } from "../../shared/session-timing.js";
import type { SyncedAgentSession } from "../agent-sync/agent-session-sync-contract.js";

type DurationTimelineRow = {
  eventType: string;
  createdAt: string;
};

export function buildTraceDurationFields(input: {
  startMs: number;
  endMs: number;
  timelineRows: readonly DurationTimelineRow[];
}): Pick<SyncedAgentSession, "activeAgent" | "waitingUser" | "wallClock"> {
  const { startMs, endMs } = input;
  const fields: Pick<
    SyncedAgentSession,
    "activeAgent" | "waitingUser" | "wallClock"
  > = {};
  if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
    fields.wallClock = formatTraceDuration(endMs - startMs);
  }
  const timingRows = input.timelineRows
    .filter((row) => Number.isFinite(Date.parse(row.createdAt)))
    .map((row) => ({
      eventType: row.eventType,
      createdAt: row.createdAt,
    }));
  const timing = computeSessionTiming(timingRows, { startMs, endMs });
  const measured = timingRows.length > 0;
  fields.activeAgent = measured
    ? formatTraceDuration(timing.activeAgentMs)
    : null;
  fields.waitingUser = measured
    ? formatTraceDuration(timing.waitingUserMs)
    : null;
  return fields;
}

export function formatTraceDuration(durationMs: number): string {
  const totalSeconds = Math.max(0, Math.round(durationMs / 1000));
  if (totalSeconds < 60) {
    return `${totalSeconds}s`;
  }
  const totalMinutes = Math.floor(totalSeconds / 60);
  if (totalMinutes < 60) {
    return `${totalMinutes}m`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
}
