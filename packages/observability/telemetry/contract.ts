import {
  createEmit,
  type TelemetryEmitChannel,
} from "@closedloop-ai/telemetry-contract/emit";
import { log } from "../log";

export const ReservedLoggerMetadataKey = {
  Origin: "origin",
  Message: "message",
  Level: "level",
  Status: "status",
  Service: "service",
  Ddsource: "ddsource",
  Ddtags: "ddtags",
  Timestamp: "timestamp",
} as const;

export type ReservedLoggerMetadataKey =
  (typeof ReservedLoggerMetadataKey)[keyof typeof ReservedLoggerMetadataKey];

const ReservedLoggerMetadataKeys = new Set<string>(
  Object.values(ReservedLoggerMetadataKey)
);

const telemetryContractLogChannel: TelemetryEmitChannel = {
  info(message, meta) {
    log.info(message, stripReservedLoggerMetadata(meta));
  },
};

export const emit = createEmit(telemetryContractLogChannel);

export function stripReservedLoggerMetadata(
  meta: Record<string, unknown>
): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(meta)) {
    if (!ReservedLoggerMetadataKeys.has(key)) {
      sanitized[key] = value;
    }
  }
  return sanitized;
}
