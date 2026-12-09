"use client";

import {
  IdleConcept,
  idleConceptLabel,
} from "@repo/api/src/types/idle-concepts";
import { formatDurationMs } from "@repo/lib/sessions/agent-session-projection-utils";
import { memo } from "react";
import type { TraceGroup } from "./trace-groups";

export const TraceIdleRow = memo(function TraceIdleRow({
  group,
}: Readonly<{ group: Extract<TraceGroup, { kind: "idle" }> }>) {
  return (
    <div className="st-sysline">
      <span className="st-sysline-text">{formatIdleRowLabel(group.gapMs)}</span>
    </div>
  );
});

export function formatIdleRowLabel(gapMs: number): string {
  return `${idleConceptLabel(IdleConcept.TraceGap)} · ${formatDurationMs(gapMs)}`;
}
