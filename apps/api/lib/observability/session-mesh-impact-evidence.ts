import { FilterToken } from "@repo/observability/telemetry/filter-tokens";
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import { Origin } from "@repo/observability/telemetry/origin";
import { createThrottledMonitoredEvent } from "./throttled-monitored-event";

const invalidEvidence = createThrottledMonitoredEvent();

export function reportSessionMeshImpactEvidenceInvalid(
  input:
    | {
        organizationId: string;
        pullRequestDetailId: string;
        providerPullRequestId: string;
      }
    | {
        organizationId: string;
        coordinationEventId: string;
      }
    | { organizationId: string; sourceKey: string }
) {
  invalidEvidence.report(
    input.organizationId,
    {
      event: "session_mesh_impact_evidence_invalid",
      payload: {
        metric: FilterToken.DataInvariantSessionMeshImpactEvidence,
        origin: Origin.Api,
        value: 1,
        _telemetryMetric: true,
      },
    },
    input
  );
}

export function emitSessionMeshImpactEvidenceCensus(
  count: number,
  sampleIds: string[]
) {
  emitTelemetryMetric({
    metric: FilterToken.DataInvariantSessionMeshImpactEvidence,
    origin: Origin.Api,
    value: count,
    sampleIds,
  });
}
