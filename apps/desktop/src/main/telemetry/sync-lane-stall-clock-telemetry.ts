import { LaneStallClockAnomaly } from "../agent-sync/session-outbox-engine-state.js";
import { Observability } from "./observability.js";
import { canDeliverTelemetry } from "./telemetry-delivery-readiness.js";
import type { TelemetryTraceContext } from "./telemetry-protocol.js";

const ANOMALY_MESSAGE: Record<LaneStallClockAnomaly, string> = {
  [LaneStallClockAnomaly.Unreadable]:
    "A pending agent-session outbox row carried an unreadable lane_stalled_since, so its lane-wide stall clock restarted on resume and the 24h abandonment bound is not being served. Suspect a corrupt local outbox row.",
  [LaneStallClockAnomaly.Future]:
    "A pending agent-session outbox row carried a lane_stalled_since ahead of the local clock that read it, so its lane-wide stall clock was clamped to now. Suspect a backward clock step.",
};

const REPORTED_ANOMALIES = new Set<LaneStallClockAnomaly>();

export function reportLaneStallClockAnomaly(
  anomaly: LaneStallClockAnomaly
): void {
  if (REPORTED_ANOMALIES.has(anomaly)) {
    return;
  }
  const trace: TelemetryTraceContext = {};
  Observability.getTelemetryEmitter().emit({
    severity: "error",
    category: "sync.lane_stall_clock.invalid",
    message: ANOMALY_MESSAGE[anomaly],
    trace,
  });
  if (canDeliverTelemetry()) {
    REPORTED_ANOMALIES.add(anomaly);
  }
}
