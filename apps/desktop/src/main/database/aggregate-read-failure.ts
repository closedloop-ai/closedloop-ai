import { isReadCancelledError } from "../../shared/read-cancellation-contract.js";
import { isTransientDbHostError } from "../../shared/transient-db-host-error.js";
import { ANALYTICS_AGGREGATE_UNAVAILABLE_MESSAGE } from "../agent-sync/agent-session-read-model.js";
import { LocalReadFailedRead } from "../telemetry/local-read-failed-diagnostics.js";
import { reportLocalReadFailed } from "../telemetry/local-read-failed-telemetry.js";
import { USAGE_AGGREGATE_UNAVAILABLE_MESSAGE } from "./session-usage-aggregate.js";

export type AggregateRead =
  | typeof LocalReadFailedRead.UsageAggregate
  | typeof LocalReadFailedRead.AnalyticsAggregate;

const UNAVAILABLE_MESSAGE: Record<AggregateRead, string> = {
  [LocalReadFailedRead.UsageAggregate]: USAGE_AGGREGATE_UNAVAILABLE_MESSAGE,
  [LocalReadFailedRead.AnalyticsAggregate]:
    ANALYTICS_AGGREGATE_UNAVAILABLE_MESSAGE,
};

export function aggregateReadFailure(
  error: unknown,
  read: AggregateRead,
  log: (message: string) => void
): unknown {
  if (isReadCancelledError(error) || isTransientDbHostError(error)) {
    return error;
  }
  const unavailableMessage = UNAVAILABLE_MESSAGE[read];
  log(
    `${unavailableMessage}: ${error instanceof Error ? error.message : String(error)}`
  );
  reportLocalReadFailed(read, error);
  return new Error(unavailableMessage);
}
