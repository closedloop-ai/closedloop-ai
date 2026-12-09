import type { TelemetryEventPayload } from "./telemetry-protocol.js";

export type TelemetryRelaySink = (event: TelemetryEventPayload) => void;

let relaySink: TelemetryRelaySink | null = null;

export function setTelemetryRelaySink(sink: TelemetryRelaySink | null): void {
  relaySink = sink;
}

export function getTelemetryRelaySink(): TelemetryRelaySink | null {
  return relaySink;
}
