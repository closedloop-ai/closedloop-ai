import { DeadEndPhase } from "@closedloop-ai/telemetry-contract/app";
import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import {
  DeadEndRateRecordName,
  DeadEndRateRecordSchema,
} from "@closedloop-ai/telemetry-contract/ipc";
import type { DesktopIpcOperation } from "./app-otel-runtime-ipc.js";
import { createDesktopOtelLogEmitChannel } from "./desktop-otel-log-emit-channel.js";

const DEAD_END_RATE_LOGGER_NAME = "closedloop-desktop-dead-end-rate";

export function recordIpcCall(operation: DesktopIpcOperation): void {
  emitRateRecord({ [TelemetryAttribute.IpcOperation]: operation });
}

export function recordRenderedDeadEnd(): void {
  emitRateRecord({ [TelemetryAttribute.DeadEndPhase]: DeadEndPhase.Rendered });
}

function emitRateRecord(attributes: Record<string, unknown>): void {
  try {
    createDesktopOtelLogEmitChannel(DEAD_END_RATE_LOGGER_NAME).info(
      DeadEndRateRecordName,
      DeadEndRateRecordSchema.parse(attributes)
    );
  } catch {}
}
