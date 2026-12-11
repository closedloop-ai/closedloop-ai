import { z } from "zod";
import { realtimeErrorCodeSchema } from "./error-codes";
import { SIGNAL_TYPE_PATTERN } from "./signal";

export const PROTOCOL_VERSION = 1;

export const REALTIME_SOCKET_PATH = "/realtime";

export type IssuedRealtimeToken = {
  token: string;
  expiresAt: number;
  url?: string;
};

export const realtimeServiceUrlSchema = z
  .url({ protocol: /^wss?$/ })
  .transform((value) => new URL(value).origin);

export const REALTIME_EVENT_PREFIX = "rt:";

export const RealtimeEvent = {
  Join: `${REALTIME_EVENT_PREFIX}join`,
  Leave: `${REALTIME_EVENT_PREFIX}leave`,
  Refresh: `${REALTIME_EVENT_PREFIX}refresh`,
  Signal: `${REALTIME_EVENT_PREFIX}signal`,
  Resync: `${REALTIME_EVENT_PREFIX}resync`,
  Drain: `${REALTIME_EVENT_PREFIX}drain`,
  Error: `${REALTIME_EVENT_PREFIX}error`,
  Welcome: `${REALTIME_EVENT_PREFIX}welcome`,
} as const;
export type RealtimeEvent = (typeof RealtimeEvent)[keyof typeof RealtimeEvent];

export const handshakeAuthSchema = z.object({
  token: z.string().min(1),
  protocol: z.literal(PROTOCOL_VERSION),
  clientVersion: z.string().min(1),
});
export type HandshakeAuth = z.infer<typeof handshakeAuthSchema>;

const channelField = z.string().min(1);

export const failureAckSchema = z.object({
  ok: z.literal(false),
  code: realtimeErrorCodeSchema,
});

export const joinPayloadSchema = z.object({ channel: channelField });
export type JoinPayload = z.infer<typeof joinPayloadSchema>;

export const joinAckSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), channelId: z.string().min(1) }),
  failureAckSchema,
]);
export type JoinAck = z.infer<typeof joinAckSchema>;

export const leavePayloadSchema = z.object({ channel: channelField });
export type LeavePayload = z.infer<typeof leavePayloadSchema>;

export const refreshPayloadSchema = z.object({ token: z.string().min(1) });
export type RefreshPayload = z.infer<typeof refreshPayloadSchema>;

export const refreshAckSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    expiresAt: z.number().int().positive(),
  }),
  failureAckSchema,
]);
export type RefreshAck = z.infer<typeof refreshAckSchema>;

export const signalPayloadSchema = z.object({
  channel: channelField,
  type: z.string().regex(SIGNAL_TYPE_PATTERN),
  data: z.json(),
});
export type SignalPayload = z.infer<typeof signalPayloadSchema>;

export const resyncPayloadSchema = z.object({
  channel: channelField.optional(),
});
export type ResyncPayload = z.infer<typeof resyncPayloadSchema>;

export const drainPayloadSchema = z.object({
  afterMs: z.number().int().nonnegative(),
});
export type DrainPayload = z.infer<typeof drainPayloadSchema>;

export const errorPayloadSchema = z.object({
  channel: channelField.optional(),
  code: realtimeErrorCodeSchema,
});
export type ErrorPayload = z.infer<typeof errorPayloadSchema>;

export const welcomePayloadSchema = z.object({
  connectionId: z.string().min(1),
  protocol: z.literal(PROTOCOL_VERSION),
});
export type WelcomePayload = z.infer<typeof welcomePayloadSchema>;

export const REALTIME_TOKEN_PATH = "/realtime/token";

export const DOC_SYNC_TOKEN_PATH = "/doc-sync/token";

export const issuedRealtimeTokenSchema: z.ZodType<IssuedRealtimeToken> =
  z.object(issuedRealtimeTokenShape());

export const DocSyncFirstOpenSeed = {
  Unconfirmed: "unconfirmed",
} as const;
export type DocSyncFirstOpenSeed =
  (typeof DocSyncFirstOpenSeed)[keyof typeof DocSyncFirstOpenSeed];

export type DocSyncTokenResponse = IssuedRealtimeToken & {
  firstOpenSeed?: DocSyncFirstOpenSeed;
  ownerUrl?: string;
};

export const docSyncTokenResponseSchema: z.ZodType<DocSyncTokenResponse> =
  z.object({
    ...issuedRealtimeTokenShape(),
    firstOpenSeed: z
      .enum([DocSyncFirstOpenSeed.Unconfirmed])
      .optional()
      .catch(undefined),
    ownerUrl: z.string().min(1).optional().catch(undefined),
  });

function issuedRealtimeTokenShape() {
  return {
    token: z.string().min(1),
    expiresAt: z.number(),
    url: z.string().optional().catch(undefined),
  };
}

export const SIGNAL_MAX_CHANNELS_PER_CONNECTION = 100;
export const SIGNAL_MESSAGE_BURST = SIGNAL_MAX_CHANNELS_PER_CONNECTION + 20;
export const SIGNAL_MESSAGE_REFILL_PER_SECOND = 10;
export const SIGNAL_FLOOD_MAX_REFUSALS = 100;
export const SIGNAL_FLOOD_WINDOW_MS = 10_000;
