import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import {
  resolveSessionDurationDetail,
  type SessionDurationWindow,
} from "@repo/app/shared/lib/session-trace/timeline-duration";
import { safeFormatDateTime } from "./session-datetime-format";

export const DURATION_UNRECORDED_DETAIL = "Length not recorded";

export const EVENT_RATE_UNAVAILABLE = "Rate unavailable";

export function resolveDurationCaption(
  window: SessionDurationWindow,
  value: string | null
): string {
  if (value === null) {
    return DURATION_UNRECORDED_DETAIL;
  }
  return resolveSessionDurationDetail(window) ?? DURATION_UNRECORDED_DETAIL;
}

export function resolveEndedMetadataValue(
  session: Pick<AgentSessionDetail, "endedAt">,
  window: SessionDurationWindow
): string {
  if (window.kind === "running") {
    return STILL_RUNNING_VALUE;
  }
  return session.endedAt
    ? safeFormatDateTime(session.endedAt)
    : END_UNRECORDED_VALUE;
}

const STILL_RUNNING_VALUE = "Still running";

const END_UNRECORDED_VALUE = "Not recorded";
