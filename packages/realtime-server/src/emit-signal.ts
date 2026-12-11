import { isSpanContextValid, trace } from "@opentelemetry/api";
import type { TransactionClient } from "@repo/database";
import { parseChannelAddress } from "@repo/realtime-contract/channels";
import {
  REALTIME_SIGNAL_CHANNEL,
  type SignalEnvelope,
  serializeSignalEnvelope,
} from "@repo/realtime-contract/signal";
import { SignalTypes } from "@repo/realtime-contract/signals";
import type { ZodType } from "zod";

export type SignalTypeRegistry = Readonly<
  Record<string, Readonly<Record<string, ZodType<SignalEnvelope["d"]>>>>
>;

export type RealtimeSignal = {
  type: string;
  data: unknown;
};

export type ChannelSignal = {
  channel: string;
  signal: RealtimeSignal;
};

export async function emitSignal(
  tx: Pick<TransactionClient, "$executeRaw">,
  channel: string,
  signal: RealtimeSignal,
  registry: SignalTypeRegistry = SignalTypes
): Promise<void> {
  const payload = signalPayload(channel, signal, registry);
  await tx.$executeRaw`SELECT pg_notify(${REALTIME_SIGNAL_CHANNEL}, ${payload})`;
}

export async function emitSignals(
  tx: Pick<TransactionClient, "$executeRaw">,
  signals: readonly ChannelSignal[],
  registry: SignalTypeRegistry = SignalTypes
): Promise<void> {
  if (signals.length === 0) {
    return;
  }
  const payloads = signals.map(({ channel, signal }) =>
    signalPayload(channel, signal, registry)
  );
  await tx.$executeRaw`SELECT pg_notify(${REALTIME_SIGNAL_CHANNEL}, payload) FROM unnest(${payloads}::text[]) WITH ORDINALITY AS signal(payload, position) ORDER BY position`;
}

function signalPayload(
  channel: string,
  signal: RealtimeSignal,
  registry: SignalTypeRegistry
): string {
  const address = parseChannelAddress(channel);
  if (address === null) {
    throw new Error("Invalid realtime channel address");
  }
  const schema = lookupSignalSchema(registry, address.kind, signal.type);
  if (schema === undefined) {
    throw new Error(
      `Realtime signal type "${signal.type}" is not declared for channel kind "${address.kind}"`
    );
  }
  const traceparent = activeTraceparent();
  return serializeSignalEnvelope({
    c: channel,
    t: signal.type,
    d: schema.parse(signal.data),
    ts: Date.now(),
    ...(traceparent === undefined ? {} : { tp: traceparent }),
  });
}

const W3C_TRACEPARENT_VERSION = "00";

export function lookupSignalSchema(
  registry: SignalTypeRegistry,
  kind: string,
  type: string
): ZodType<SignalEnvelope["d"]> | undefined {
  if (!Object.hasOwn(registry, kind)) {
    return undefined;
  }
  const types = registry[kind];
  return types !== undefined && Object.hasOwn(types, type)
    ? types[type]
    : undefined;
}

function activeTraceparent(): string | undefined {
  const spanContext = trace.getActiveSpan()?.spanContext();
  if (spanContext === undefined || !isSpanContextValid(spanContext)) {
    return undefined;
  }
  const flags = spanContext.traceFlags.toString(16).padStart(2, "0");
  return `${W3C_TRACEPARENT_VERSION}-${spanContext.traceId}-${spanContext.spanId}-${flags}`;
}
