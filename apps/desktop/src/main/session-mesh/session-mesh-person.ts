import {
  SESSION_MESH_NO_REPOSITORY,
  type SessionMeshPresenceInput,
  sessionMeshPresenceValidator,
} from "@repo/api/src/types/session-mesh";
import { sessionMeshPersonAgentId } from "@repo/api/src/types/session-mesh-local";
import type { LiveSession } from "./session-mesh-command-session.js";
import { SESSION_MESH_PRESENCE_PATH } from "./session-mesh-heartbeat.js";
import type { SessionMeshOperationQueue } from "./session-mesh-operation-queue.js";
import { SESSION_MESH_SESSION_PRESENCE_SECONDS } from "./session-mesh-registration.js";

function sessionMeshPersonPresence(identity: {
  userId: string;
  computeTargetId: string;
}): SessionMeshPresenceInput {
  return sessionMeshPresenceValidator.parse({
    agentId: sessionMeshPersonAgentId(identity),
    harness: "unknown",
    expiresInSeconds: SESSION_MESH_SESSION_PRESENCE_SECONDS,
    workspace: {
      repository: SESSION_MESH_NO_REPOSITORY,
      revision: SESSION_MESH_NO_REPOSITORY,
    },
  });
}

export async function registerSessionMeshPerson(
  sourceKey: string,
  identity: { userId: string; computeTargetId: string } | null,
  queue: Pick<SessionMeshOperationQueue, "enqueue" | "drain">
): Promise<LiveSession | null> {
  if (!identity) {
    return null;
  }
  const presence = sessionMeshPersonPresence(identity);
  const key = `presence:${presence.agentId}`;
  queue.enqueue(sourceKey, SESSION_MESH_PRESENCE_PATH, presence, key);
  await queue.drain(sourceKey, key);
  return { presence, sourceKey, touched: Date.now(), cwd: "" };
}
