import { getTelemetryRelaySink } from "./telemetry-relay-sink.js";

let deliverable: (() => boolean) | null = null;

export function setTelemetryDeliverable(
  predicate: (() => boolean) | null
): void {
  deliverable = predicate;
}

export function canDeliverTelemetry(): boolean {
  if (getTelemetryRelaySink()) {
    return true;
  }
  return deliverable?.() ?? true;
}
