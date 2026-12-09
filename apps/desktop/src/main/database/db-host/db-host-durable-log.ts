import type { DurableLogSink } from "../../logging/durable-log-sink.js";
import {
  type DbHostDurableLogResponse,
  DbHostResponseKind,
} from "./db-host-protocol.js";

export type DbHostDurableLogRelayDeps = {
  post: (message: DbHostDurableLogResponse) => void;
};

export function createDbHostDurableLogRelay(
  deps: DbHostDurableLogRelayDeps
): DurableLogSink {
  return (level, line) => {
    try {
      deps.post({ kind: DbHostResponseKind.DurableLog, level, line });
    } catch {}
  };
}
