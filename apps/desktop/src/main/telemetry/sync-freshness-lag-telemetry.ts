import { FreshestSessionLagAnomaly } from "../agent-sync/agent-session-freshness-lag.js";
import { Observability } from "./observability.js";
import { canDeliverTelemetry } from "./telemetry-delivery-readiness.js";
import type { TelemetryTraceContext } from "./telemetry-protocol.js";

const ANOMALY_MESSAGE: Record<FreshestSessionLagAnomaly, string> = {
  [FreshestSessionLagAnomaly.UnreadableUpdatedAt]:
    "A confirmed agent-session sync batch carried no readable session updated_at, so desktop→cloud freshness is unmeasurable for it. Suspect a corrupt local session row.",
  [FreshestSessionLagAnomaly.FutureUpdatedAt]:
    "A confirmed agent-session sync batch carried a session updated_at ahead of the local clock that acked it, so desktop→cloud freshness is unmeasurable for it. Suspect a backward clock step.",
};

const REPORTED_ANOMALIES = new Set<FreshestSessionLagAnomaly>();

export function reportFreshestSessionLagAnomaly(
  anomaly: FreshestSessionLagAnomaly
): void {
  if (REPORTED_ANOMALIES.has(anomaly)) {
    return;
  }
  const trace: TelemetryTraceContext = {};
  Observability.getTelemetryEmitter().emit({
    severity: "error",
    category: "sync.freshest_session_lag.unmeasurable",
    message: ANOMALY_MESSAGE[anomaly],
    trace,
  });
  if (canDeliverTelemetry()) {
    REPORTED_ANOMALIES.add(anomaly);
  }
}
