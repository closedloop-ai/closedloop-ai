"use client";

import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import {
  claudeReportedCost,
  costLabelIsFigure,
  deriveCostAvailability,
} from "@repo/app/agents/lib/cost-availability";
import { formatCost } from "@repo/app/shared/lib/format-utils";
import type { ReactNode } from "react";
export function SessionCostValue({
  estimate,
  session,
}: Readonly<{ estimate: ReactNode; session: AgentSessionDetail }>) {
  const reported = claudeReportedCost(session);
  if (!(reported !== null)) {
    return estimate;
  }
  const estimateIsFigure = costLabelIsFigure(deriveCostAvailability(session));
  return (
    <span className="prd-cost-pair">
      <span className="prd-cost-figure">
        <span>{estimate}</span>
        {estimateIsFigure ? (
          <span className="prd-cost-source">ClosedLoop estimate</span>
        ) : null}
      </span>
      <span className="prd-cost-figure">
        <span>{formatCost(reported)}</span>
        <span className="prd-cost-source">Claude reported</span>
      </span>
    </span>
  );
}
