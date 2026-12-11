import { DbHostResponseKind } from "../database/db-host/db-host-protocol.js";
import { Observability } from "./observability.js";
import { classifyTelemetryEventPayloadRefusal } from "./telemetry-event-payload.js";
import {
  DbHostTelemetryRefusalReason,
  type TelemetryCategory,
  type TelemetryTraceContext,
} from "./telemetry-protocol.js";

export const DB_HOST_TELEMETRY_REFUSED_CATEGORY: TelemetryCategory =
  "desktop.db_host.telemetry_refused";

const REFUSAL_LOG_MESSAGE =
  "db-host telemetry relay: dropped a child event whose payload is missing a severity, category, or message, or whose diagnostics carry a known field of the wrong type";

const QUERY_COUNT_REFUSAL_MESSAGE =
  "Main discarded impossible count metadata from a db-host session-list projection while preserving the successful read and every valid sibling field.";

export function reportInvalidDbHostQueryCountMetadata(): void {
  const trace: TelemetryTraceContext = {};
  Observability.getTelemetryEmitter().emit({
    severity: "error",
    category: DB_HOST_TELEMETRY_REFUSED_CATEGORY,
    message: QUERY_COUNT_REFUSAL_MESSAGE,
    trace,
    diagnostics: {
      dbHostTelemetryRefused: {
        reason: DbHostTelemetryRefusalReason.UnknownShape,
      },
    },
  });
}

export function reportRefusedChildTelemetry(input: {
  message: unknown;
  onLog: (message: string) => void;
}): void {
  const { message, onLog } = input;
  if (
    typeof message !== "object" ||
    message === null ||
    (message as { kind?: unknown }).kind !== DbHostResponseKind.Telemetry
  ) {
    return;
  }
  const reason = classifyTelemetryEventPayloadRefusal(
    (message as { event?: unknown }).event
  );
  if (reason === undefined) {
    return;
  }
  onLog(REFUSAL_LOG_MESSAGE);
  const trace: TelemetryTraceContext = {};
  Observability.getTelemetryEmitter().emit({
    severity: "error",
    category: DB_HOST_TELEMETRY_REFUSED_CATEGORY,
    message: `Main refused a telemetry event relayed by the db-host child (${reason}). Whatever that child was reporting is lost.`,
    trace,
    diagnostics: { dbHostTelemetryRefused: { reason } },
  });
}
