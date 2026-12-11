import type { SessionMeshPresenceInput } from "@repo/api/src/types/session-mesh";
import { SessionMeshHarness } from "@repo/api/src/types/session-mesh-harness";
import { isGrokSessionCollectionEnabled } from "../settings/grok-collection-flag.js";
import {
  SessionMeshCommandRejection,
  type SessionMeshHookEvent,
  type SessionMeshHookResult,
} from "./session-mesh-hook-contract.js";
import type { SessionMeshOperationQueue } from "./session-mesh-operation-queue.js";
import type { SessionMeshRetainedPresence } from "./session-mesh-presence-state.js";
import { SESSION_MESH_DISABLED } from "./session-mesh-publish-result.js";
import type { SessionMeshLiveSession } from "./session-mesh-session-registry.js";

export function isSessionMeshHarnessAdmitted(
  harness: SessionMeshPresenceInput["harness"]
): boolean {
  return (
    harness !== SessionMeshHarness.Grok || isGrokSessionCollectionEnabled()
  );
}

export function dropUnadmittedSessionMeshSessions(
  sourceKey: string,
  runtime: {
    sessions: Map<string, SessionMeshLiveSession>;
    retained: SessionMeshRetainedPresence;
    operationQueue: SessionMeshOperationQueue;
  }
): void {
  const { sessions, retained, operationQueue } = runtime;
  for (const [agentId, session] of sessions) {
    if (isSessionMeshHarnessAdmitted(session.presence.harness)) {
      continue;
    }
    retained.forget(agentId);
    operationQueue.enqueue(
      sourceKey,
      "/session-mesh/presence",
      { agentId },
      `unregister:${agentId}`,
      "DELETE"
    );
    sessions.delete(agentId);
  }
}

export function refuseUnadmittedSessionMeshEvent(
  event: SessionMeshHookEvent
): Promise<SessionMeshHookResult> | null {
  if (isSessionMeshHarnessAdmitted(event.harness)) {
    return null;
  }
  return event.hookType === "MeshCommand"
    ? Promise.reject(new SessionMeshCommandRejection(SESSION_MESH_DISABLED))
    : Promise.resolve({ awaitContext: false });
}
