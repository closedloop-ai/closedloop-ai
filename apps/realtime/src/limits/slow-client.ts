import { log } from "@repo/observability/log";
import type { RealtimeSocket } from "../edge/socket-server";

export function dropSlowClient(
  socket: RealtimeSocket,
  maxBufferedPackets: number
): void {
  const { conn } = socket;
  let dropping = false;
  const onPacketCreate = () => {
    const buffered = bufferedPacketCount(conn);
    if (dropping || buffered < maxBufferedPackets) {
      return;
    }
    dropping = true;
    log.warn("Realtime dropped a slow client", {
      event: SLOW_CLIENT_DROPPED_EVENT,
      socketId: socket.id,
      bufferedPackets: buffered,
    });
    queueMicrotask(() => conn.close(true));
  };
  conn.on("packetCreate", onPacketCreate);
  socket.once("disconnect", () => conn.off("packetCreate", onPacketCreate));
}

export function bufferedPacketCount(conn: object): number {
  const buffer: unknown = Reflect.get(conn, "writeBuffer");
  return Array.isArray(buffer) ? buffer.length : 0;
}

export const SLOW_CLIENT_DROPPED_EVENT = "realtime.slow_client_dropped";
