import type { ParsedChannelAddress } from "@repo/realtime-contract/channels";
import type { GrantAccess } from "@repo/realtime-contract/grants";
import type { RealtimeServer, RealtimeSocket } from "../edge/socket-server";
import { signalClass } from "./signal";

export const DeliveryClass = {
  Signal: "signal",
} as const;
export type DeliveryClass = (typeof DeliveryClass)[keyof typeof DeliveryClass];

export type MessageRateLimit = {
  burst: number;
  refillPerSecond: number;
};

export type FloodLimit = {
  maxRefusals: number;
  windowMs: number;
};

export type DeliveryClassLimits = {
  maxPacketBytes: number;
  maxChannelsPerConnection: number;
  messageRate: MessageRateLimit;
  flood: FloodLimit;
  maxBufferedPackets: number;
};

export type DeliveryClassRuntime = {
  start(io: RealtimeServer): void;
  onConnection(socket: RealtimeSocket): void;
  onJoin(socket: RealtimeSocket, address: string): void;
  onLeave(socket: RealtimeSocket, address: string): void;
};

export type DeliveryClassModule = {
  subscribeAccess: GrantAccess;
  clientPublish: boolean;
  serverPublish: boolean;
  limits: DeliveryClassLimits;
  runtime: DeliveryClassRuntime;
};

export const DELIVERY_CLASSES: Record<DeliveryClass, DeliveryClassModule> = {
  [DeliveryClass.Signal]: signalClass,
};

export function resolveDeliveryClass(
  _address: ParsedChannelAddress
): DeliveryClass {
  return DeliveryClass.Signal;
}

export function deliveryClassRuntimes(): DeliveryClassRuntime[] {
  return Object.values(DELIVERY_CLASSES).map((module) => module.runtime);
}

export function maxPacketBytesAcrossClasses(): number {
  return largestLimit((limits) => limits.maxPacketBytes);
}

export type ConnectionLimits = {
  messageRate: MessageRateLimit;
  flood: FloodLimit;
  maxBufferedPackets: number;
};

export function connectionLimitsAcrossClasses(): ConnectionLimits {
  return {
    messageRate: {
      burst: largestLimit((limits) => limits.messageRate.burst),
      refillPerSecond: largestLimit(
        (limits) => limits.messageRate.refillPerSecond
      ),
    },
    flood: {
      maxRefusals: largestLimit((limits) => limits.flood.maxRefusals),
      windowMs: largestLimit((limits) => limits.flood.windowMs),
    },
    maxBufferedPackets: largestLimit((limits) => limits.maxBufferedPackets),
  };
}

function largestLimit(read: (limits: DeliveryClassLimits) => number): number {
  return Math.max(
    ...Object.values(DELIVERY_CLASSES).map((module) => read(module.limits))
  );
}
