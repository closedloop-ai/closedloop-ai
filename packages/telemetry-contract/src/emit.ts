import type { TelemetrySchemaName } from "./schema-name";
import type {
  SchemaShape,
  TelemetryEmitFunction,
  TelemetrySpanEmitFunction,
  TelemetrySpanEnvelopePayload,
} from "./schema-shape";

export const TelemetryEmitMetadataKey = {
  SchemaName: "telemetry.schema_name",
} as const;

export type TelemetryEmitMetadataKey =
  (typeof TelemetryEmitMetadataKey)[keyof typeof TelemetryEmitMetadataKey];

export type TelemetryEmitChannel = {
  info(message: string, meta: Record<string, unknown>): void;
};

export type TelemetrySpanEmitChannel = {
  span(
    envelope: TelemetrySpanEnvelopePayload<
      TelemetrySchemaName,
      SchemaShape<TelemetrySchemaName>
    >
  ): void;
};

export class TelemetryEmitChannelNotConfiguredError extends Error {
  constructor() {
    super("Telemetry emit channel is not configured");
    this.name = "TelemetryEmitChannelNotConfiguredError";
  }
}

export class TelemetrySpanEmitChannelNotConfiguredError extends Error {
  constructor() {
    super("Telemetry span emit channel is not configured");
    this.name = "TelemetrySpanEmitChannelNotConfiguredError";
  }
}

let configuredTelemetryEmitChannel: TelemetryEmitChannel | null = null;
let configuredTelemetrySpanEmitChannel: TelemetrySpanEmitChannel | null = null;

export function createEmit(
  channel: TelemetryEmitChannel
): TelemetryEmitFunction {
  return (schemaName, payload) => {
    emitToChannel(channel, schemaName, payload.name, payload.attributes);
  };
}

export function configureTelemetryEmitChannel(
  channel: TelemetryEmitChannel | null
): void {
  configuredTelemetryEmitChannel = channel;
}

export function createSpanEmit(
  channel: TelemetrySpanEmitChannel
): TelemetrySpanEmitFunction {
  return (payload) => {
    channel.span(payload);
  };
}

export function configureTelemetrySpanEmitChannel(
  channel: TelemetrySpanEmitChannel | null
): void {
  configuredTelemetrySpanEmitChannel = channel;
}

export const emit: TelemetryEmitFunction = (schemaName, payload) => {
  if (!configuredTelemetryEmitChannel) {
    throw new TelemetryEmitChannelNotConfiguredError();
  }
  emitToChannel(
    configuredTelemetryEmitChannel,
    schemaName,
    payload.name,
    payload.attributes
  );
};

export const emitSpan: TelemetrySpanEmitFunction = (payload) => {
  if (!configuredTelemetrySpanEmitChannel) {
    throw new TelemetrySpanEmitChannelNotConfiguredError();
  }
  configuredTelemetrySpanEmitChannel.span(payload);
};

function emitToChannel(
  channel: TelemetryEmitChannel,
  schemaName: TelemetrySchemaName,
  message: string,
  attributes: Record<string, unknown>
): void {
  channel.info(message, {
    ...attributes,
    [TelemetryEmitMetadataKey.SchemaName]: schemaName,
  });
}
