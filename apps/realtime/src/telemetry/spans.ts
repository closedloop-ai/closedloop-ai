import {
  type Attributes,
  type Context,
  isSpanContextValid,
  ROOT_CONTEXT,
  type SpanContext,
  TraceFlags,
  trace,
} from "@opentelemetry/api";
import type { InternalAuthKind } from "@repo/http-service/internal-auth";
import type { JoinOutcome } from "../edge/channels";
import type { RealtimeSocket } from "../edge/socket-server";

export const RealtimeSpan = {
  Connection: "realtime.connection",
  ConnectionAdmitted: "realtime.connection_admitted",
  HandshakeRejected: "realtime.handshake_rejected",
  Join: "realtime.join",
  JoinRejected: "realtime.join_rejected",
  SignalFanOut: "realtime.signal_fanout",
  ListenReconnect: "realtime.listen_reconnect",
  Resync: "realtime.resync",
  InternalRequest: "realtime.internal_request",
  BusApply: "realtime.bus_apply",
} as const;

export const RealtimeSpanAttribute = {
  ConnectionId: "realtime.connection_id",
  OrgId: "realtime.org_id",
  UserId: "realtime.user_id",
  ClientVersion: "realtime.client_version",
  ChannelKind: "realtime.channel.kind",
  Code: "realtime.code",
  DisconnectReason: "realtime.disconnect_reason",
  SignalType: "realtime.signal.type",
  Recipients: "realtime.signal.recipients",
  EmitToDeliveryMs: "realtime.signal.emit_to_delivery_ms",
  TraceparentSampled: "realtime.signal.traceparent_sampled",
  Outcome: "realtime.outcome",
  Cause: "realtime.cause",
  Attempts: "realtime.attempts",
  InternalPath: "realtime.internal.path",
  HttpStatus: "realtime.internal.http_status",
  InternalAuth: "realtime.internal.auth",
  BusOp: "realtime.bus.op",
  RevokeTarget: "realtime.revoke.target",
  Sockets: "realtime.sockets",
} as const;

export const FanOutOutcome = {
  Delivered: "delivered",
  NoRecipients: "no_recipients",
  Dropped: "dropped",
} as const;
export type FanOutOutcome = (typeof FanOutOutcome)[keyof typeof FanOutOutcome];

export function startConnectionSpan(
  socket: RealtimeSocket
): (disconnectReason: string) => void {
  const attributes: Attributes = {
    ...socketAttributes(socket),
    [RealtimeSpanAttribute.ClientVersion]: socket.data.clientVersion.slice(
      0,
      MAX_CLIENT_VERSION_LENGTH
    ),
  };
  tracer().startSpan(RealtimeSpan.ConnectionAdmitted, { attributes }).end();
  const span = tracer().startSpan(RealtimeSpan.Connection, { attributes });
  return (disconnectReason) => {
    span.setAttribute(RealtimeSpanAttribute.DisconnectReason, disconnectReason);
    span.end();
  };
}

export function recordHandshakeRejection(socketId: string, code: string): void {
  tracer()
    .startSpan(RealtimeSpan.HandshakeRejected, {
      attributes: {
        [RealtimeSpanAttribute.ConnectionId]: socketId,
        [RealtimeSpanAttribute.Code]: code,
      },
    })
    .end();
}

export function startJoinSpan(
  socket: RealtimeSocket
): (outcome: JoinOutcome) => void {
  const span = tracer().startSpan(RealtimeSpan.Join, {
    attributes: socketAttributes(socket),
  });
  return ({ ack, kind }) => {
    if (kind !== undefined) {
      span.setAttribute(RealtimeSpanAttribute.ChannelKind, kind);
    }
    if (!ack.ok) {
      span.updateName(RealtimeSpan.JoinRejected);
      span.setAttribute(RealtimeSpanAttribute.Code, ack.code);
    }
    span.end();
  };
}

export type SignalFanOutRecord =
  | {
      outcome: typeof FanOutOutcome.Dropped;
      reason: string;
    }
  | {
      outcome:
        | typeof FanOutOutcome.Delivered
        | typeof FanOutOutcome.NoRecipients;
      kind: string | undefined;
      type: string;
      recipients: number;
      emitToDeliveryMs: number | undefined;
      traceparent: string | undefined;
    };

export function recordSignalFanOut(record: SignalFanOutRecord): void {
  const attributes: Attributes = {
    [RealtimeSpanAttribute.Outcome]: record.outcome,
  };
  let parent: Context | undefined;
  if (record.outcome === FanOutOutcome.Dropped) {
    attributes[RealtimeSpanAttribute.Code] = record.reason;
  } else {
    attributes[RealtimeSpanAttribute.SignalType] = record.type;
    attributes[RealtimeSpanAttribute.Recipients] = record.recipients;
    if (record.kind !== undefined) {
      attributes[RealtimeSpanAttribute.ChannelKind] = record.kind;
    }
    if (record.emitToDeliveryMs !== undefined) {
      attributes[RealtimeSpanAttribute.EmitToDeliveryMs] =
        record.emitToDeliveryMs;
    }
    const emitter = traceparentSpanContext(record.traceparent);
    if (emitter) {
      attributes[RealtimeSpanAttribute.TraceparentSampled] =
        // biome-ignore lint/suspicious/noBitwiseOperators: W3C trace flags are a bit field, and sampled is one bit of it.
        (emitter.traceFlags & TraceFlags.SAMPLED) !== 0;
      parent = trace.setSpanContext(ROOT_CONTEXT, {
        ...emitter,
        traceFlags: TraceFlags.SAMPLED,
      });
    }
  }
  tracer().startSpan(RealtimeSpan.SignalFanOut, { attributes }, parent).end();
}

export const ResyncCause = {
  ListenResumed: "listen_resumed",
  BusResumed: "bus_resumed",
} as const;
export type ResyncCause = (typeof ResyncCause)[keyof typeof ResyncCause];

export function recordResync(cause: ResyncCause, sockets: number): void {
  tracer()
    .startSpan(RealtimeSpan.Resync, {
      attributes: {
        [RealtimeSpanAttribute.Cause]: cause,
        [RealtimeSpanAttribute.Sockets]: sockets,
      },
    })
    .end();
}

export function recordListenReconnect(
  cause: string,
  lostAt: number,
  attempts: number
): void {
  tracer()
    .startSpan(RealtimeSpan.ListenReconnect, {
      startTime: lostAt,
      attributes: {
        [RealtimeSpanAttribute.Cause]: cause,
        [RealtimeSpanAttribute.Attempts]: attempts,
      },
    })
    .end();
}

export type InternalRequestRecord = {
  path: string;
  status: number;
  kind?: string;
  type?: string;
  revokeTarget?: string;
  auth?: InternalAuthKind;
  oidcRejection?: string;
  stsRejection?: string;
};

export function recordInternalRequest(record: InternalRequestRecord): void {
  const attributes: Attributes = {
    [RealtimeSpanAttribute.InternalPath]: record.path,
    [RealtimeSpanAttribute.HttpStatus]: record.status,
  };
  if (record.kind !== undefined) {
    attributes[RealtimeSpanAttribute.ChannelKind] = record.kind;
  }
  if (record.type !== undefined) {
    attributes[RealtimeSpanAttribute.SignalType] = record.type;
  }
  if (record.revokeTarget !== undefined) {
    attributes[RealtimeSpanAttribute.RevokeTarget] = record.revokeTarget;
  }
  if (record.auth !== undefined) {
    attributes[RealtimeSpanAttribute.InternalAuth] = record.auth;
  }
  const rejection = record.oidcRejection ?? record.stsRejection;
  if (rejection !== undefined) {
    attributes[RealtimeSpanAttribute.Cause] = rejection;
  }
  tracer().startSpan(RealtimeSpan.InternalRequest, { attributes }).end();
}

export function recordBusApply(
  op: string,
  sockets: number,
  revokeTarget?: string
): void {
  const attributes: Attributes = {
    [RealtimeSpanAttribute.BusOp]: op,
    [RealtimeSpanAttribute.Sockets]: sockets,
  };
  if (revokeTarget !== undefined) {
    attributes[RealtimeSpanAttribute.RevokeTarget] = revokeTarget;
  }
  tracer().startSpan(RealtimeSpan.BusApply, { attributes }).end();
}

function traceparentSpanContext(
  traceparent: string | undefined
): SpanContext | undefined {
  const match = traceparent?.match(TRACEPARENT_PATTERN);
  if (!match) {
    return undefined;
  }
  const [, traceId, spanId, flags] = match;
  const context = {
    traceId,
    spanId,
    traceFlags: Number.parseInt(flags, 16),
    isRemote: true,
  };
  return isSpanContextValid(context) ? context : undefined;
}

const TRACEPARENT_PATTERN = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;

function socketAttributes(socket: RealtimeSocket): Attributes {
  return {
    [RealtimeSpanAttribute.ConnectionId]: socket.id,
    [RealtimeSpanAttribute.OrgId]: socket.data.claims.org,
    [RealtimeSpanAttribute.UserId]: socket.data.claims.sub,
  };
}

function tracer() {
  return trace.getTracer(REALTIME_TRACER_NAME);
}

const REALTIME_TRACER_NAME = "closedloop.realtime";

export const MAX_CLIENT_VERSION_LENGTH = 64;
