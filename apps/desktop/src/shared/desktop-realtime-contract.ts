import { RealtimeStatus } from "@repo/realtime-client/port";
import {
  MAX_CHANNEL_ADDRESS_BYTES,
  utf8ByteLength,
} from "@repo/realtime-contract/channels";
import { realtimeErrorCodeSchema } from "@repo/realtime-contract/error-codes";
import { signalPayloadSchema } from "@repo/realtime-contract/protocol";
import { z } from "zod";

const channelSchema = z
  .string()
  .min(1)
  .refine((channel) => utf8ByteLength(channel) <= MAX_CHANNEL_ADDRESS_BYTES);

export const desktopRealtimeChannelRequestSchema = z.object({
  channel: channelSchema,
});
export type DesktopRealtimeChannelRequest = z.infer<
  typeof desktopRealtimeChannelRequestSchema
>;

const realtimeStatusSchema = z.enum(RealtimeStatus);

export const desktopRealtimeJoinResultSchema = z.object({
  status: realtimeStatusSchema,
  joined: z.boolean(),
});
export type DesktopRealtimeJoinResult = z.infer<
  typeof desktopRealtimeJoinResultSchema
>;

export const DesktopRealtimeEventKind = {
  Signal: "signal",
  Resync: "resync",
  Joined: "joined",
  Error: "error",
  Status: "status",
} as const;
export type DesktopRealtimeEventKind =
  (typeof DesktopRealtimeEventKind)[keyof typeof DesktopRealtimeEventKind];

export const desktopRealtimeEventSchema = z.discriminatedUnion("event", [
  z.object({
    event: z.literal(DesktopRealtimeEventKind.Signal),
    channel: channelSchema,
    signal: signalPayloadSchema.omit({ channel: true }),
  }),
  z.object({
    event: z.literal(DesktopRealtimeEventKind.Resync),
    channel: channelSchema,
  }),
  z.object({
    event: z.literal(DesktopRealtimeEventKind.Joined),
    channel: channelSchema,
  }),
  z.object({
    event: z.literal(DesktopRealtimeEventKind.Error),
    channel: channelSchema,
    code: realtimeErrorCodeSchema,
  }),
  z.object({
    event: z.literal(DesktopRealtimeEventKind.Status),
    status: realtimeStatusSchema,
  }),
]);
export type DesktopRealtimeEvent = z.infer<typeof desktopRealtimeEventSchema>;

export type DesktopRealtimeApi = {
  join: (request: DesktopRealtimeChannelRequest) => Promise<unknown>;
  leave: (request: DesktopRealtimeChannelRequest) => Promise<unknown>;
  onEvent: (callback: (event: unknown) => void) => () => void;
};
