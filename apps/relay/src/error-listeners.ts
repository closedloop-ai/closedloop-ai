import type { Server as HttpServer } from "node:http";
import { log } from "@repo/observability/log";
import { ErrorClass } from "@repo/observability/telemetry/schema";
import type { Server, Socket } from "socket.io";

type SocketErrorContext = {
  organizationId?: string;
  userId?: string;
};

function describeError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return typeof error === "string" ? error : "unknown";
}

export function attachHttpServerErrorLogging(server: HttpServer): void {
  server.on("error", (error: Error) => {
    log.error("Relay HTTP server error", {
      errorClass: ErrorClass.Connection,
      code: (error as NodeJS.ErrnoException).code,
      error: describeError(error),
    });
  });
}

export function attachSocketErrorLogging(
  socket: Pick<Socket, "id" | "on">,
  context: SocketErrorContext = {}
): void {
  socket.on("error", (error: unknown) => {
    log.error("Relay socket error", {
      socketId: socket.id,
      errorClass: ErrorClass.Protocol,
      organizationId: context.organizationId,
      userId: context.userId,
      error: describeError(error),
    });
  });
}

type EngineConnectionError = {
  code?: number;
  message?: string;
};

export function attachEngineConnectionErrorLogging(io: Server): void {
  io.engine.on("connection_error", (error: EngineConnectionError) => {
    log.warn("Relay engine connection error", {
      errorClass: ErrorClass.Connection,
      code: error?.code,
      error: error?.message ?? "unknown",
    });
  });
}
