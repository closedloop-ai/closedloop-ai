import type { AgentComponentInvocationAnchor } from "@repo/api/src/types/agent-component-invocation";
import type { TranscriptTurnIdentity } from "@repo/api/src/types/agent-session";
import { transcriptIdentityMatchesInvocationAnchor } from "../../lib/session-trace/transcript-turn-items";

export function formatTraceClock(ms: number): string | null {
  const date = new Date(ms);
  if (!Number.isFinite(date.getTime())) {
    return null;
  }
  let hours = date.getHours();
  const suffix = hours < 12 ? "am" : "pm";
  hours = hours % 12 || 12;
  const minutes = date.getMinutes();
  return `${hours}${minutes ? `:${String(minutes).padStart(2, "0")}` : ""}${suffix}`;
}

export function formatTraceTimestamp(value: string | Date): string {
  if (value instanceof Date) {
    return formatTraceClock(value.getTime()) ?? "";
  }
  const ms = Date.parse(value);
  if (Number.isFinite(ms)) {
    return formatTraceClock(ms) ?? value;
  }
  return value;
}

export function invocationAnchorTarget(
  identity: TranscriptTurnIdentity | null | undefined,
  anchor: AgentComponentInvocationAnchor | null | undefined
): "true" | undefined {
  return transcriptIdentityMatchesInvocationAnchor(identity, anchor)
    ? "true"
    : undefined;
}
