"use client";

import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import {
  CellText,
  DurationCell,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-cells";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table";
import type { ReactNode } from "react";
import { deriveSessionCostLabel } from "../../lib/cost-availability";
import { useSessionMetricEvidence } from "./session-metric-evidence";
import { SessionCostValue } from "./values/session-cost-value";
import { useSessionDurationValue } from "./values/session-duration-value";
import { SessionTokenCountValue } from "./values/session-token-count-value";

export function SessionDetailsDurationCell({
  session,
}: Readonly<{ session: AgentSessionDetail }>) {
  const { explanation, wallClock } = useSessionDurationValue({ session });
  if (wallClock === null) {
    return <GridEmptyValue />;
  }
  return <DurationCell evidence={explanation ?? ""} text={wallClock} />;
}

export function SessionDetailsTokenCell({
  session,
  value,
}: {
  session: AgentSessionDetail;
  value: number | null | undefined;
}) {
  const { recordedUsage, explanation } =
    useSessionMetricEvidence(session).tokens;
  return (
    <SessionMetricCell explanation={explanation}>
      <SessionTokenCountValue usageRecorded={recordedUsage} value={value} />
    </SessionMetricCell>
  );
}

export function SessionDetailsCostCell({
  session,
}: {
  session: AgentSessionDetail;
}) {
  const explanation = useSessionMetricEvidence(session).cost;
  return (
    <SessionMetricCell explanation={explanation}>
      <SessionCostValue
        estimate={deriveSessionCostLabel(session)}
        session={session}
      />
    </SessionMetricCell>
  );
}

function SessionMetricCell({
  children,
  explanation,
}: {
  children: ReactNode;
  explanation?: string;
}) {
  return (
    <CellText className="flex-wrap gap-x-2">
      {children}
      {explanation ? (
        <span className="text-muted-foreground text-xs">{explanation}</span>
      ) : null}
    </CellText>
  );
}
