import type { TelemetryTraceContext } from "./telemetry-protocol.js";

let desktopClientVersion = "";

export function setDesktopClientVersion(version: string): void {
  desktopClientVersion = version;
}

export function getDesktopClientVersion(): string {
  return desktopClientVersion;
}

export function buildDesktopClientVersionTrace(): TelemetryTraceContext {
  return desktopClientVersion ? { desktopClientVersion } : {};
}
