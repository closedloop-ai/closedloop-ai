import {
  type PoolWarning,
  setPoolWarningWriter,
} from "@repo/database/pool-telemetry";
import { log } from "@repo/observability/log";

export function routePoolWarningsToLog(): void {
  setPoolWarningWriter(writePoolWarningToLog);
}

function writePoolWarningToLog({
  level: _level,
  status: _status,
  message,
  ...fields
}: PoolWarning): void {
  log.warn(message, fields);
}
