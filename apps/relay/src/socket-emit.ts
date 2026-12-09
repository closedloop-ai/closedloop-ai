import { DesktopHelloNackReason } from "@repo/api/src/types/compute-target";
import type { Socket } from "socket.io";

export function emitSocketEvents(
  socket: Pick<Socket, "emit">,
  events: Array<{ event: string; payload: unknown }>
): void {
  for (const { event, payload } of events) {
    socket.emit(event, payload);
  }
}

export function emitHelloInternalErrorNack(socket: Pick<Socket, "emit">): void {
  emitSocketEvents(socket, [
    {
      event: "desktop.hello.nack",
      payload: { reason: DesktopHelloNackReason.InternalError },
    },
  ]);
}
