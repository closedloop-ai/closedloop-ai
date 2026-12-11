import {
  LOCAL_READ_FAILED_CATEGORY,
  relayLocalReadFailed,
} from "./local-read-failed-telemetry.js";
import { Observability } from "./observability.js";
import { processExceptionTelemetryBridge } from "./process-exception-telemetry-bridge.js";
import {
  MARKETPLACE_MANIFEST_INVALID_TELEMETRY_CATEGORY,
  MARKETPLACE_MANIFEST_VALIDATION_ERROR_MESSAGE,
  MARKETPLACE_MANIFEST_VALIDATION_ERROR_NAME,
  type TelemetryEventPayload,
} from "./telemetry-protocol.js";

export function emitRelayedChildTelemetry(event: TelemetryEventPayload): void {
  if (event.category === MARKETPLACE_MANIFEST_INVALID_TELEMETRY_CATEGORY) {
    const error = new Error(
      event.message || MARKETPLACE_MANIFEST_VALIDATION_ERROR_MESSAGE
    );
    error.name = MARKETPLACE_MANIFEST_VALIDATION_ERROR_NAME;
    processExceptionTelemetryBridge.emitMainException(error);
    return;
  }
  if (event.category === LOCAL_READ_FAILED_CATEGORY) {
    relayLocalReadFailed(event);
    return;
  }
  Observability.getTelemetryEmitter().emit(event);
}
