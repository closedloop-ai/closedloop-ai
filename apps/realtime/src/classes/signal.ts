import { GrantAccess } from "@repo/realtime-contract/grants";
import {
  SIGNAL_FLOOD_MAX_REFUSALS,
  SIGNAL_FLOOD_WINDOW_MS,
  SIGNAL_MAX_CHANNELS_PER_CONNECTION,
  SIGNAL_MESSAGE_BURST,
  SIGNAL_MESSAGE_REFILL_PER_SECOND,
} from "@repo/realtime-contract/protocol";
import { signalRuntime } from "../signal/runtime";
import type { DeliveryClassModule } from "./registry";

export const SIGNAL_MAX_PACKET_BYTES = 16 * 1024;
export const SIGNAL_MAX_BUFFERED_PACKETS =
  10 * SIGNAL_MAX_CHANNELS_PER_CONNECTION;

export const signalClass: DeliveryClassModule = {
  subscribeAccess: GrantAccess.Read,
  clientPublish: false,
  serverPublish: true,
  limits: {
    maxPacketBytes: SIGNAL_MAX_PACKET_BYTES,
    maxChannelsPerConnection: SIGNAL_MAX_CHANNELS_PER_CONNECTION,
    messageRate: {
      burst: SIGNAL_MESSAGE_BURST,
      refillPerSecond: SIGNAL_MESSAGE_REFILL_PER_SECOND,
    },
    flood: {
      maxRefusals: SIGNAL_FLOOD_MAX_REFUSALS,
      windowMs: SIGNAL_FLOOD_WINDOW_MS,
    },
    maxBufferedPackets: SIGNAL_MAX_BUFFERED_PACKETS,
  },
  runtime: signalRuntime,
};
