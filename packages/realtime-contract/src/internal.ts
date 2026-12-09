import { z } from "zod";
import {
  isChannelOrgId,
  parseChannelAddress,
  utf8ByteLength,
} from "./channels";
import { MAX_SIGNAL_PAYLOAD_BYTES, SIGNAL_TYPE_PATTERN } from "./signal";

export const RealtimeInternalPath = {
  Publish: "/internal/publish",
  Revoke: "/internal/revoke",
} as const;
export type RealtimeInternalPath =
  (typeof RealtimeInternalPath)[keyof typeof RealtimeInternalPath];

export const REALTIME_BUS_CHANNEL = "rt:bus";

const channelAddressSchema = z
  .string()
  .refine((address) => parseChannelAddress(address) !== null);

const publishFieldsSchema = z.object({
  channel: channelAddressSchema,
  type: z.string().regex(SIGNAL_TYPE_PATTERN),
  data: z.json(),
});

export const internalPublishBodySchema = publishFieldsSchema.refine(
  (body) => utf8ByteLength(JSON.stringify(body)) <= MAX_SIGNAL_PAYLOAD_BYTES
);
export type InternalPublishBody = z.infer<typeof internalPublishBodySchema>;

export const revokeTargetSchema = z.union([
  z.strictObject({ userId: z.string().min(1) }),
  z.strictObject({ channel: channelAddressSchema }),
  z.strictObject({ orgId: z.string().refine(isChannelOrgId) }),
]);
export type RevokeTarget = z.infer<typeof revokeTargetSchema>;

export const internalRevokeBodySchema = z.object({
  target: revokeTargetSchema,
});
export type InternalRevokeBody = z.infer<typeof internalRevokeBodySchema>;

export const BusOp = {
  Publish: "publish",
  Revoke: "revoke",
} as const;
export type BusOp = (typeof BusOp)[keyof typeof BusOp];

export const busMessageSchema = z.discriminatedUnion("op", [
  publishFieldsSchema.extend({ op: z.literal(BusOp.Publish) }),
  z.object({ op: z.literal(BusOp.Revoke), target: revokeTargetSchema }),
]);
export type BusMessage = z.infer<typeof busMessageSchema>;

export function isRealtimeOnlyOidcAudience(audience: string): boolean {
  return !audience
    .toLowerCase()
    .startsWith(VERCEL_DEFAULT_OIDC_AUDIENCE_PREFIX);
}

const VERCEL_DEFAULT_OIDC_AUDIENCE_PREFIX = "https://vercel.com/";

export const REALTIME_INTERNAL_STS_AUDIENCE = "realtime-internal";
