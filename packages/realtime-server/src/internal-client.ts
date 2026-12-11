import { parseChannelAddress } from "@repo/realtime-contract/channels";
import {
  type InternalPublishBody,
  internalPublishBodySchema,
  REALTIME_INTERNAL_STS_AUDIENCE,
  RealtimeInternalPath,
  type RevokeTarget,
  revokeTargetSchema,
} from "@repo/realtime-contract/internal";
import { SignalTypes } from "@repo/realtime-contract/signals";
import {
  lookupSignalSchema,
  type RealtimeSignal,
  type SignalTypeRegistry,
} from "./emit-signal";
import {
  createInternalServiceCaller,
  InternalCallFailure,
  type InternalServiceConfig,
  parseInternalServiceConfig,
} from "./internal-call";

export type RealtimeInternalConfig = InternalServiceConfig;

export function parseRealtimeInternalConfig(env: {
  internalUrl: string | undefined;
  oidcAudience: string | undefined;
  stsRegion?: string | undefined;
}): RealtimeInternalConfig | undefined {
  return parseInternalServiceConfig({
    internalUrl: env.internalUrl,
    oidcAudience: env.oidcAudience,
    ...(env.stsRegion === undefined
      ? {}
      : {
          sts: {
            audience: REALTIME_INTERNAL_STS_AUDIENCE,
            region: env.stsRegion,
          },
        }),
  });
}

export const RealtimeCallFailure = InternalCallFailure;
export type RealtimeCallFailure = InternalCallFailure;

export type RealtimeCallResult =
  | { ok: true }
  | { ok: false; failure: RealtimeCallFailure; status?: number };

export type RealtimeServerClient = {
  publish(
    channel: string,
    signal: RealtimeSignal,
    registry?: SignalTypeRegistry
  ): Promise<RealtimeCallResult>;
  revoke(target: RevokeTarget): Promise<RealtimeCallResult>;
};

export type RealtimeServerClientOptions = {
  config: RealtimeInternalConfig | undefined;
  fetch?: typeof fetch;
  timeoutMs?: number;
};

export function createRealtimeServerClient(
  options: RealtimeServerClientOptions
): RealtimeServerClient {
  const timeoutMs = options.timeoutMs ?? REALTIME_INTERNAL_CALL_TIMEOUT_MS;
  const caller = createInternalServiceCaller({
    config: options.config,
    fetch: options.fetch,
    events: {
      failed: {
        event: REALTIME_INTERNAL_CALL_FAILED_EVENT,
        message: "Realtime internal call failed",
      },
      notConfigured: {
        event: REALTIME_INTERNAL_NOT_CONFIGURED_EVENT,
        message: "Realtime internal calls are not configured",
      },
    },
    accept: (status) => status === HTTP_ACCEPTED,
  });

  const call = async (
    path: RealtimeInternalPath,
    body: unknown
  ): Promise<RealtimeCallResult> => {
    const response = await caller.call({
      method: "POST",
      path,
      body,
      timeoutMs,
    });
    if (response.ok) {
      return { ok: true };
    }
    return response.status === undefined
      ? { ok: false, failure: response.failure }
      : { ok: false, failure: response.failure, status: response.status };
  };

  const invalid = (path: RealtimeInternalPath): RealtimeCallResult => {
    caller.fail(path, RealtimeCallFailure.Invalid);
    return { ok: false, failure: RealtimeCallFailure.Invalid };
  };

  return {
    publish(channel, signal, registry = SignalTypes) {
      const body = publishBody(channel, signal, registry);
      if (body === undefined) {
        return Promise.resolve(invalid(RealtimeInternalPath.Publish));
      }
      return call(RealtimeInternalPath.Publish, body);
    },
    revoke(target) {
      const parsed = revokeTargetSchema.safeParse(target);
      if (!parsed.success) {
        return Promise.resolve(invalid(RealtimeInternalPath.Revoke));
      }
      return call(RealtimeInternalPath.Revoke, { target: parsed.data });
    },
  };
}

function publishBody(
  channel: string,
  signal: RealtimeSignal,
  registry: SignalTypeRegistry
): InternalPublishBody | undefined {
  const address = parseChannelAddress(channel);
  if (address === null) {
    return undefined;
  }
  const schema = lookupSignalSchema(registry, address.kind, signal.type);
  const data = schema?.safeParse(signal.data);
  if (!data?.success) {
    return undefined;
  }
  const body = internalPublishBodySchema.safeParse({
    channel,
    type: signal.type,
    data: data.data,
  });
  return body.success ? body.data : undefined;
}

const HTTP_ACCEPTED = 202;

export const REALTIME_INTERNAL_CALL_TIMEOUT_MS = 2000;

export const REALTIME_INTERNAL_CALL_FAILED_EVENT =
  "realtime.internal_call_failed";
export const REALTIME_INTERNAL_NOT_CONFIGURED_EVENT =
  "realtime.internal_not_configured";
