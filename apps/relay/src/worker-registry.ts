import { log } from "@repo/observability/log";
import type { Socket } from "socket.io";
import type { WorkerContext } from "./worker-heartbeat.js";

const MAX_PENDING_BUFFER_SIZE = 100;

export const workersByTargetId = new Map<string, WorkerContext>();
export const socketToTarget = new Map<string, string>();

export function cleanupOldWorker(
  socket: Socket,
  newTargetId: string,
  lastHeartbeatAckAt: Map<string, number>
): void {
  const oldTargetId = socketToTarget.get(socket.id);
  if (!oldTargetId || oldTargetId === newTargetId) {
    return;
  }

  const oldWorker = workersByTargetId.get(oldTargetId);
  if (oldWorker?.socket.id !== socket.id) {
    return;
  }

  disposeWorkerTimers(oldWorker);
  workersByTargetId.delete(oldTargetId);
  lastHeartbeatAckAt.delete(oldTargetId);
}

export function pushPendingBuffer(
  socket: Socket,
  event: string,
  ...args: unknown[]
): void {
  if (socket.data.pendingBuffer.length >= MAX_PENDING_BUFFER_SIZE) {
    log.warn("Pending buffer full, dropping event", {
      socketId: socket.id,
      event,
    });
    return;
  }
  socket.data.pendingBuffer.push({ event, args });
}

export function drainPendingBuffer(socket: Socket): void {
  socket.data.pendingBuffer = [];
}

export function disposeWorkerTimers(worker: WorkerContext | undefined): void {
  if (!worker) {
    return;
  }
  if (worker.heartbeatTimer !== null) {
    clearInterval(worker.heartbeatTimer);
  }
  if (worker.degradedTimer !== null) {
    clearTimeout(worker.degradedTimer);
  }
}
