import {
  SESSION_MESH_PRESENCE_BATCH_MAX,
  type SessionMeshWorkspace,
  sessionMeshPresenceBatchResponseValidator,
} from "@repo/api/src/types/session-mesh";
import type { SessionMeshHookResult } from "./session-mesh-hook-contract.js";
import { SessionMeshCloudError } from "./session-mesh-outbox-policy.js";
import {
  isSessionMeshSessionPastBackstop,
  SESSION_MESH_FAILING_SESSION_RETRY_MS,
  type SessionMeshLiveSession,
} from "./session-mesh-session-registry.js";

const BATCH_PATH = "/session-mesh/presence/batch";
export const SESSION_MESH_PRESENCE_PATH = "/session-mesh/presence";

type SessionMeshHeartbeatDeps = {
  sessions: Map<string, SessionMeshLiveSession>;
  sourceKey: string;
  now: () => number;
  log: (message: string) => void;
  isCurrent: () => boolean;
  request: (endpoint: string, body: unknown) => Promise<unknown>;
  poll: (
    agentId: string,
    workspace: SessionMeshWorkspace
  ) => Promise<SessionMeshHookResult>;
  deliver: (agentId: string, context: SessionMeshHookResult) => void;
  wake?: (agentId: string, messageIds: string[]) => void;
  labels: {
    startRefresh(sessions: Map<string, SessionMeshLiveSession>): void;
  };
  batch: { unsupported: boolean };
};

export async function runSessionMeshHeartbeat(
  deps: SessionMeshHeartbeatDeps
): Promise<void> {
  deps.labels.startRefresh(deps.sessions);
  const due = dueSessions(deps);
  const refreshed = deps.batch.unsupported
    ? await refreshEach(deps, due)
    : await refreshBatched(deps, due);
  for (const [agentId, session] of refreshed) {
    if (!deps.isCurrent()) {
      return;
    }
    if (session.betweenTurns) {
      continue;
    }
    try {
      const context = await deps.poll(agentId, session.presence.workspace);
      if (deps.isCurrent() && context.additionalContext) {
        deps.deliver(agentId, context);
      }
    } catch (error) {
      markFailing(deps, agentId, session, error);
    }
  }
}

type Due = [agentId: string, session: SessionMeshLiveSession][];

function dueSessions(deps: SessionMeshHeartbeatDeps): Due {
  const now = deps.now();
  const due: Due = [];
  for (const [agentId, session] of [...deps.sessions]) {
    if (
      session.sourceKey !== deps.sourceKey ||
      isSessionMeshSessionPastBackstop(session.touched, now)
    ) {
      deps.sessions.delete(agentId);
      continue;
    }
    if (session.failing && session.failing.retryAt > now) {
      continue;
    }
    due.push([agentId, session]);
  }
  return due;
}

async function refreshBatched(
  deps: SessionMeshHeartbeatDeps,
  due: Due
): Promise<Due> {
  const refreshed: Due = [];
  for (
    let start = 0;
    start < due.length;
    start += SESSION_MESH_PRESENCE_BATCH_MAX
  ) {
    const chunk = due.slice(start, start + SESSION_MESH_PRESENCE_BATCH_MAX);
    let results: Map<string, string | null>;
    try {
      const response = sessionMeshPresenceBatchResponseValidator.parse(
        await deps.request(BATCH_PATH, {
          presences: chunk.map(([, session]) => session.presence),
        })
      );
      results = new Map(
        response.results.map((result) => [
          result.agentId,
          result.ok ? null : (result.code ?? "refused"),
        ])
      );
      for (const wake of response.wakes ?? []) {
        if (chunk.some(([agentId]) => agentId === wake.agentId)) {
          deps.wake?.(wake.agentId, wake.messageIds);
        }
      }
    } catch (error) {
      if (error instanceof SessionMeshCloudError && error.status === 404) {
        deps.batch.unsupported = true;
        return [...refreshed, ...(await refreshEach(deps, due.slice(start)))];
      }
      deps.log(`Session Mesh heartbeat failed: ${String(error)}`);
      return refreshed;
    }
    for (const [agentId, session] of chunk) {
      const refusal = results.get(agentId);
      if (refusal === null) {
        session.failing = undefined;
        refreshed.push([agentId, session]);
      } else {
        markFailing(
          deps,
          agentId,
          session,
          new Error(`Session Mesh presence refused: ${refusal ?? "no answer"}`)
        );
      }
    }
  }
  return refreshed;
}

async function refreshEach(
  deps: SessionMeshHeartbeatDeps,
  due: Due
): Promise<Due> {
  const refreshed: Due = [];
  let failedInARow = 0;
  for (const [agentId, session] of due) {
    try {
      await deps.request(SESSION_MESH_PRESENCE_PATH, session.presence);
      session.failing = undefined;
      failedInARow = 0;
      refreshed.push([agentId, session]);
    } catch (error) {
      markFailing(deps, agentId, session, error);
      failedInARow += 1;
      if (failedInARow > 1 || !deps.isCurrent()) {
        break;
      }
    }
  }
  return refreshed;
}

function markFailing(
  deps: SessionMeshHeartbeatDeps,
  agentId: string,
  session: SessionMeshLiveSession,
  error: unknown
): void {
  if (!session.failing) {
    deps.log(
      `Session Mesh presence refresh failed for ${agentId}: ${String(error)}`
    );
  }
  session.failing = {
    retryAt: deps.now() + SESSION_MESH_FAILING_SESSION_RETRY_MS,
  };
}
