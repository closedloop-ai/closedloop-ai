import { log } from "@repo/observability/log";
import { redactGatewaySessionId } from "@repo/observability/redact-correlation";
import type { Socket } from "socket.io";
import { forwardSocketEvent } from "./vercel-client.js";
import {
  pushPendingBuffer,
  socketToTarget,
  workersByTargetId,
} from "./worker-registry.js";

type PresenceAuth = {
  organizationId: string;
  userId: string;
  clerkUserId?: string;
};

/**
 * Before a gateway-aware hello, forward an empty payload. The relay never
 * forwards the installed Desktop's retired command counters (ISS-13473).
 */
const FORWARDED_PRESENCE_PAYLOAD: Readonly<Record<string, never>> =
  Object.freeze({});

export function registerPresenceHandler(
  socket: Socket,
  auth: PresenceAuth
): void {
  socket.on("desktop.presence", async (payload: unknown) => {
    const targetId = socketToTarget.get(socket.id);
    if (!targetId) {
      pushPendingBuffer(socket, "desktop.presence", payload);
      return;
    }

    const worker = workersByTargetId.get(targetId);
    const gatewaySessionId = worker?.gatewaySessionId;

    try {
      await forwardPresence(
        socket,
        auth,
        targetId,
        gatewaySessionId,
        worker?.helloGatewayId
      );
    } catch (error) {
      log.error("Failed forwarding presence", {
        socketId: socket.id,
        targetId,
        gatewaySessionIdHash: redactGatewaySessionId(gatewaySessionId),
        error,
      });
    }
  });
}

export async function forwardPresence(
  socket: Socket,
  auth: PresenceAuth,
  targetId: string,
  gatewaySessionId: string | undefined,
  helloGatewayId?: string
): Promise<void> {
  const result = await forwardSocketEvent(
    "desktop.presence",
    helloGatewayId ? { gatewayId: helloGatewayId } : FORWARDED_PRESENCE_PAYLOAD,
    auth,
    targetId,
    gatewaySessionId
  );
  if (result.disconnect) {
    socket.disconnect(true);
  }
}
