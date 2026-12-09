"use client";

import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import { getAutonomyLabel } from "@repo/app/agents/lib/autonomy";
import { TRACE_PREFIX_COUNTED_NOTE } from "@repo/app/shared/lib/trace-truncation-copy";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table";

export function SessionAutonomyValue({
  session,
}: Readonly<{ session: SessionAutonomyValueSession }>) {
  if (session.autonomy == null) {
    return <GridEmptyValue />;
  }
  return `${getAutonomyLabel(session.autonomy)} | ${session.autonomy}/100`;
}

export function resolveSessionAutonomyExplanation(
  session: SessionAutonomyValueSession
): string | undefined {
  if (session.autonomy == null) {
    return "Autonomy was not recorded for this session";
  }
  if (session.autonomyTruncated) {
    return `Autonomy was ${TRACE_PREFIX_COUNTED_NOTE}`;
  }
  return undefined;
}

export type SessionAutonomyValueSession = Pick<
  AgentSessionDetail,
  "autonomy" | "autonomyTruncated"
>;
