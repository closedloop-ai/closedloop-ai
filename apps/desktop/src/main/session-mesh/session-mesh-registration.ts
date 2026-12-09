import { sessionMeshTraceSubjects } from "./session-mesh-artifact-trace.js";
import type { SessionMeshHookEvent } from "./session-mesh-hook-contract.js";
import {
  type SessionMeshRetainedPresence,
  sessionMeshEffectiveIntent,
  sessionMeshPresenceFor,
  sessionMeshRetainedIntent,
} from "./session-mesh-presence-state.js";
import type { SessionMeshWorktreeBranch } from "./session-mesh-work-evidence.js";

type Workspace = Parameters<typeof sessionMeshPresenceFor>[0]["workspace"];

export function buildSessionMeshRegistration(input: {
  retained: SessionMeshRetainedPresence;
  event: SessionMeshHookEvent;
  sourceKey: string;
  agentId: string;
  label?: string;
  sessionId: string;
  workspace: Workspace;
  branch: string | undefined;
  defaultBranch?: string;
  worktreeBranch: SessionMeshWorktreeBranch;
  editing: boolean;
}) {
  const { retained, event, sourceKey, agentId, sessionId, workspace, branch } =
    input;
  const prior = retained.get(agentId);
  const ownIntent = sessionMeshRetainedIntent(prior, sourceKey);
  const intent = sessionMeshEffectiveIntent(
    ownIntent,
    retained.get(`${event.harness}:${sessionId}`),
    sourceKey
  );
  const trace = sessionMeshTraceSubjects(event, workspace.repository, {
    branch,
    editing: input.editing,
    worktreeBranch: input.worktreeBranch,
    intent,
  });
  const presence = sessionMeshPresenceFor({
    prior,
    sourceKey,
    agentId,
    ...(input.label ? { label: input.label } : {}),
    sessionId,
    harness: event.harness,
    expiresInSeconds: SESSION_MESH_SESSION_PRESENCE_SECONDS,
    workspace,
    trace,
    ...(branch ? { branch } : {}),
    ...(input.defaultBranch ? { defaultBranch: input.defaultBranch } : {}),
  });
  return { presence, trace, ownIntent };
}

export const SESSION_MESH_SESSION_PRESENCE_SECONDS = 90;
