import type { TelemetryRelaySink } from "../../telemetry/telemetry-relay-sink.js";
import {
  DbHostResponseKind,
  type DbHostTelemetryResponse,
} from "./db-host-protocol.js";

export type DbHostTelemetryRelayDeps = {
  post: (message: DbHostTelemetryResponse) => void;
  log: (message: string) => void;
};

export function createDbHostTelemetryRelaySink(
  deps: DbHostTelemetryRelayDeps
): TelemetryRelaySink {
  return (event) => {
    try {
      deps.post({ kind: DbHostResponseKind.Telemetry, event });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      try {
        deps.log(
          `db-host telemetry relay: could not post a ${event.category} event to main (${detail})`
        );
      } catch {}
    }
  };
}
