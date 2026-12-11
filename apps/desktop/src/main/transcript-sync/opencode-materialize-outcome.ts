import { ImportHealthEvent } from "@closedloop-ai/telemetry-contract/app";
import type { MaterializeImportHealthEvent } from "../telemetry/app-otel-runtime-import-health.js";

export const OpencodeMaterializeFailure = {
  TimedOut: "timed_out",
  Failed: "failed",
  Canceled: "canceled",
} as const;

export type OpencodeMaterializeFailure =
  (typeof OpencodeMaterializeFailure)[keyof typeof OpencodeMaterializeFailure];

export class OpencodeMaterializeError extends Error {
  readonly reason: OpencodeMaterializeFailure;
  readonly joined: boolean;

  constructor(
    reason: OpencodeMaterializeFailure,
    message: string,
    options?: { joined?: boolean }
  ) {
    super(message);
    this.name = "OpencodeMaterializeError";
    this.reason = reason;
    this.joined = options?.joined ?? false;
  }
}

const MATERIALIZE_IMPORT_HEALTH_EVENTS: Record<
  OpencodeMaterializeFailure,
  MaterializeImportHealthEvent | null
> = {
  [OpencodeMaterializeFailure.TimedOut]: ImportHealthEvent.MaterializeTimedOut,
  [OpencodeMaterializeFailure.Failed]: ImportHealthEvent.MaterializeFailed,
  [OpencodeMaterializeFailure.Canceled]: null,
};

export function importHealthEventForMaterializeRejection(
  error: unknown
): MaterializeImportHealthEvent | undefined {
  if (!(error instanceof OpencodeMaterializeError)) {
    return ImportHealthEvent.MaterializeFailed;
  }
  if (error.joined) {
    return undefined;
  }
  return MATERIALIZE_IMPORT_HEALTH_EVENTS[error.reason] ?? undefined;
}

export function joinedMaterializeRejection(
  error: unknown
): OpencodeMaterializeError {
  if (error instanceof OpencodeMaterializeError) {
    return new OpencodeMaterializeError(error.reason, error.message, {
      joined: true,
    });
  }
  return new OpencodeMaterializeError(
    OpencodeMaterializeFailure.Failed,
    error instanceof Error ? error.message : String(error),
    { joined: true }
  );
}
