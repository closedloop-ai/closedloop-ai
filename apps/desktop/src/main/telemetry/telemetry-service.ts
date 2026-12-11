import { Buffer } from "node:buffer";
import {
  TELEMETRY_MAX_FIELD_BYTES,
  type TelemetryEventPayload,
} from "./telemetry-protocol.js";

export type EnrichedTelemetryEvent = TelemetryEventPayload & {
  schemaVersion: string;
  timestamp: string;
};

export type TelemetryServiceOptions = {
  sendTelemetry: (event: EnrichedTelemetryEvent) => void;
  desktopBuildCommit?: string;
};

export class TelemetryService {
  private readonly options: TelemetryServiceOptions;
  private readonly desktopBuildCommit: string | undefined;
  private computeTargetId: string | undefined;

  constructor(options: TelemetryServiceOptions) {
    this.options = options;
    this.desktopBuildCommit = options.desktopBuildCommit;
  }

  setTargetId(id: string): void {
    this.computeTargetId = id;
  }

  emit(event: TelemetryEventPayload): void {
    try {
      const enrichedEvent = this.enrichEvent(event);
      this.options.sendTelemetry(enrichedEvent);
    } catch {}
  }

  private enrichEvent(event: TelemetryEventPayload): EnrichedTelemetryEvent {
    let trace = event.trace;

    if (this.computeTargetId) {
      trace = { ...event.trace, computeTargetId: this.computeTargetId };
    }

    let diagnostics = event.diagnostics;
    if (diagnostics?.logTail) {
      diagnostics = {
        ...diagnostics,
        logTail: truncateToBytes(
          diagnostics.logTail,
          TELEMETRY_MAX_FIELD_BYTES
        ),
      };
    }
    if (diagnostics?.stderrTail) {
      diagnostics = {
        ...diagnostics,
        stderrTail: truncateToBytes(
          diagnostics.stderrTail,
          TELEMETRY_MAX_FIELD_BYTES
        ),
      };
    }

    const {
      gatewaySessionId,
      desktopBuildCommit: _callerBuildCommit,
      ...restTrace
    } = trace ?? {};

    return {
      ...event,
      schemaVersion: "1",
      timestamp: new Date().toISOString(),
      trace: {
        ...restTrace,
        commandId: trace?.commandId ?? "",
        operationId: trace?.operationId ?? "",
        computeTargetId: trace?.computeTargetId ?? this.computeTargetId ?? "",
        ...(gatewaySessionId ? { gatewaySessionId } : {}),
        ...(this.desktopBuildCommit
          ? { desktopBuildCommit: this.desktopBuildCommit }
          : {}),
      },
      diagnostics,
    };
  }
}

function truncateToBytes(value: string, maxBytes: number): string {
  const encoded = Buffer.from(value, "utf8");
  if (encoded.length <= maxBytes) {
    return value;
  }
  const tail = encoded.subarray(encoded.length - maxBytes);
  const newlineIndex = tail.indexOf(0x0a);
  const trimmed = newlineIndex >= 0 ? tail.subarray(newlineIndex + 1) : tail;
  return trimmed.toString("utf8");
}
