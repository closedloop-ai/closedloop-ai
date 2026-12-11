import { isDbHostShutdownError } from "../../shared/db-host-shutdown-error.js";
import { isDbStoreOpDeadlineError } from "../../shared/db-store-op-deadline-error.js";
import { isReadCancelledError } from "../../shared/read-cancellation-contract.js";
import { isTransientDbHostError } from "../../shared/transient-db-host-error.js";
import { buildDesktopClientVersionTrace } from "./desktop-client-version.js";
import type { LocalReadFailedRead } from "./local-read-failed-diagnostics.js";
import { Observability } from "./observability.js";
import { canDeliverTelemetry } from "./telemetry-delivery-readiness.js";
import type {
  TelemetryCategory,
  TelemetryEventPayload,
} from "./telemetry-protocol.js";
import { getTelemetryRelaySink } from "./telemetry-relay-sink.js";

export const LOCAL_READ_FAILED_CATEGORY: TelemetryCategory =
  "desktop.local_read.failed";

const LOCAL_READ_FAILED_MESSAGE =
  "A local SQLite read the desktop depends on failed for a reason other than a cancellation or a db-host restart. The read degraded safely; the driver error is in the desktop-local log.";

const reported = new Set<LocalReadFailedRead>();

export function reportLocalReadFailed(
  read: LocalReadFailedRead,
  error: unknown
): void {
  if (
    isReadCancelledError(error) ||
    isTransientDbHostError(error) ||
    isDbHostShutdownError(error) ||
    isDbStoreOpDeadlineError(error)
  ) {
    return;
  }
  emitOncePerRead(read, {
    severity: "error",
    category: LOCAL_READ_FAILED_CATEGORY,
    message: LOCAL_READ_FAILED_MESSAGE,
    trace: buildDesktopClientVersionTrace(),
    diagnostics: { localReadFailed: { read } },
  });
}

export function relayLocalReadFailed(event: TelemetryEventPayload): void {
  const stamped: TelemetryEventPayload = {
    ...event,
    trace: { ...event.trace, ...buildDesktopClientVersionTrace() },
  };
  const read = event.diagnostics?.localReadFailed?.read;
  if (read === undefined) {
    Observability.getTelemetryEmitter().emit(stamped);
    return;
  }
  emitOncePerRead(read, stamped);
}

export function resetLocalReadFailedReports(): void {
  reported.clear();
}

function emitOncePerRead(
  read: LocalReadFailedRead,
  event: TelemetryEventPayload
): void {
  if (reported.has(read)) {
    return;
  }
  Observability.getTelemetryEmitter().emit(event);
  if (getTelemetryRelaySink() === null && canDeliverTelemetry()) {
    reported.add(read);
  }
}
