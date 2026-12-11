import type { InsightsScope } from "@repo/api/src/types/insights";
import { log } from "@repo/observability/log";

export type SessionMeshFunnel = {
  delivered: number;
  routed: number;
  engaged: number;
  judged: number;
};

export function logSessionMeshFunnel(
  organizationId: string,
  scope: InsightsScope,
  funnel: SessionMeshFunnel
): void {
  log.info(
    JSON.stringify({
      level: "info",
      status: "ok",
      event: "session_mesh_funnel",
      organizationId,
      scope,
      delivered: funnel.delivered,
      routed: funnel.routed,
      engaged: funnel.engaged,
      judged: funnel.judged,
      routedRate: rate(funnel.routed, funnel.delivered),
      engagedRate: rate(funnel.engaged, funnel.routed),
      judgedRate: rate(funnel.judged, funnel.engaged),
    })
  );
}

function rate(numerator: number, denominator: number): number | null {
  if (!(Number.isFinite(denominator) && denominator > 0)) {
    return null;
  }
  const value = numerator / denominator;
  return Number.isFinite(value) ? value : null;
}
