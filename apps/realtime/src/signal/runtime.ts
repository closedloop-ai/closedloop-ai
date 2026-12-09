import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import { Origin } from "@repo/observability/telemetry/origin";
import {
  RealtimeEvent,
  type ResyncPayload,
} from "@repo/realtime-contract/protocol";
import type { DeliveryClassRuntime } from "../classes/registry";
import type { RealtimeServer, RealtimeSocket } from "../edge/socket-server";
import { RealtimeCount } from "../telemetry/gauges";
import { type ResyncCause, recordResync } from "../telemetry/spans";

type JoinedRooms = Map<RealtimeSocket, Set<string>>;

const joinedByServer = new WeakMap<RealtimeServer, JoinedRooms>();

export const signalRuntime: DeliveryClassRuntime = {
  start(io) {
    joinedByServer.set(io, new Map());
  },
  onConnection(socket) {
    socket.once("disconnect", () => {
      joinedRoomsOf(socket)?.delete(socket);
    });
  },
  onJoin(socket, address) {
    const joined = joinedRoomsOf(socket);
    if (!(joined && socket.connected)) {
      return;
    }
    const rooms = joined.get(socket) ?? new Set<string>();
    rooms.add(address);
    joined.set(socket, rooms);
  },
  onLeave(socket, address) {
    const joined = joinedRoomsOf(socket);
    const rooms = joined?.get(socket);
    if (!(joined && rooms)) {
      return;
    }
    rooms.delete(address);
    if (rooms.size === 0) {
      joined.delete(socket);
    }
  },
};

export function resyncAll(io: RealtimeServer): number {
  const joined = joinedByServer.get(io);
  if (!joined) {
    return 0;
  }
  const payload: ResyncPayload = {};
  for (const socket of joined.keys()) {
    socket.emit(RealtimeEvent.Resync, payload);
  }
  return joined.size;
}

function joinedRoomsOf(socket: RealtimeSocket): JoinedRooms | undefined {
  return joinedByServer.get(socket.nsp.server);
}

export function resyncAllRecorded(
  io: RealtimeServer,
  cause: ResyncCause
): void {
  const sockets = resyncAll(io);
  recordResync(cause, sockets);
  emitTelemetryMetric({
    metric: RealtimeCount.Resyncs,
    origin: Origin.Realtime,
    value: sockets,
    cause,
  });
}
