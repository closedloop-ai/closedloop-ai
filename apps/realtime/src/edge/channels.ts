import {
  type ParsedChannelAddress,
  parseChannelAddress,
} from "@repo/realtime-contract/channels";
import { RealtimeErrorCode } from "@repo/realtime-contract/error-codes";
import { matchGrant } from "@repo/realtime-contract/grants";
import {
  type ErrorPayload,
  type JoinAck,
  RealtimeEvent,
} from "@repo/realtime-contract/protocol";
import type { Revocations } from "@repo/realtime-contract/revocations";
import type { RealtimeTokenClaims } from "@repo/realtime-contract/token";
import {
  DELIVERY_CLASSES,
  type DeliveryClass,
  resolveDeliveryClass,
} from "../classes/registry";
import type { RealtimeSocket } from "./socket-server";

export type JoinOutcome = {
  ack: JoinAck;
  kind: string | undefined;
};

export function admitJoin(
  socket: RealtimeSocket,
  channel: string,
  revocations: Revocations
): JoinOutcome {
  const address = parseChannelAddress(channel);
  if (address === null) {
    return { ack: refused(RealtimeErrorCode.BadScope), kind: undefined };
  }
  const { kind } = address;
  const deliveryClass = resolveDeliveryClass(address);
  const module = DELIVERY_CLASSES[deliveryClass];
  const { claims } = socket.data;
  if (
    !isGranted(claims, channel, deliveryClass) ||
    revocations.covers(claims, channel)
  ) {
    return { ack: refused(RealtimeErrorCode.Forbidden), kind };
  }
  if (socket.rooms.has(channel)) {
    return { ack: { ok: true, channelId: channel }, kind };
  }
  if (
    joinedChannelCount(socket, deliveryClass) >=
    module.limits.maxChannelsPerConnection
  ) {
    return { ack: refused(RealtimeErrorCode.RateLimited), kind };
  }
  socket.join(channel);
  module.runtime.onJoin(socket, channel);
  return { ack: { ok: true, channelId: channel }, kind };
}

export function leaveChannel(socket: RealtimeSocket, channel: string): void {
  const address = parseChannelAddress(channel);
  if (address !== null && socket.rooms.has(channel)) {
    leaveJoined(socket, channel, address);
  }
}

export function leaveUngrantedChannels(
  socket: RealtimeSocket,
  revocations: Revocations
): void {
  const { claims } = socket.data;
  for (const room of [...socket.rooms]) {
    const address = parseChannelAddress(room);
    if (
      address === null ||
      (isGranted(claims, room, resolveDeliveryClass(address)) &&
        !revocations.covers(claims, room))
    ) {
      continue;
    }
    closeChannel(socket, room, address);
  }
}

export function revokeChannel(
  socket: RealtimeSocket,
  channel: string
): boolean {
  const address = parseChannelAddress(channel);
  if (address === null || !socket.rooms.has(channel)) {
    return false;
  }
  closeChannel(socket, channel, address);
  return true;
}

function closeChannel(
  socket: RealtimeSocket,
  channel: string,
  address: ParsedChannelAddress
): void {
  leaveJoined(socket, channel, address);
  const payload: ErrorPayload = {
    channel,
    code: RealtimeErrorCode.Forbidden,
  };
  socket.emit(RealtimeEvent.Error, payload);
}

function leaveJoined(
  socket: RealtimeSocket,
  channel: string,
  address: ParsedChannelAddress
): void {
  socket.leave(channel);
  DELIVERY_CLASSES[resolveDeliveryClass(address)].runtime.onLeave(
    socket,
    channel
  );
}

function isGranted(
  claims: RealtimeTokenClaims,
  channel: string,
  deliveryClass: DeliveryClass
): boolean {
  return matchGrant(
    claims.grants,
    channel,
    DELIVERY_CLASSES[deliveryClass].subscribeAccess,
    claims.org
  );
}

function joinedChannelCount(
  socket: RealtimeSocket,
  deliveryClass: DeliveryClass
): number {
  let count = 0;
  for (const room of socket.rooms) {
    const address = parseChannelAddress(room);
    if (address !== null && resolveDeliveryClass(address) === deliveryClass) {
      count += 1;
    }
  }
  return count;
}

function refused(code: RealtimeErrorCode): JoinAck {
  return { ok: false, code };
}
