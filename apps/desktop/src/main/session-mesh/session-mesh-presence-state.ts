import {
  type SessionMeshPresenceInput,
  type SessionMeshWorkspace,
  sessionMeshPresenceValidator,
} from "@repo/api/src/types/session-mesh";
import type {
  SessionMeshStatedIntent,
  SessionMeshTraceSubjects,
} from "./session-mesh-artifact-trace.js";
import type { SessionMeshHookEvent } from "./session-mesh-hook-contract.js";

const MAX_RETAINED_PATHS = 200;
const MAX_RETAINED_SYMBOLS = 200;
const MAX_RETAINED_ARTIFACTS = 100;

const PRESENCE_CAPABILITIES = [
  "poll_inbox",
  "native_delivery",
  "context_reply",
] as const;

function carryForward(
  prior: { presence: SessionMeshPresenceInput; sourceKey: string } | undefined,
  sourceKey: string,
  repository: string
): SessionMeshPresenceInput | undefined {
  if (
    prior?.sourceKey === sourceKey &&
    prior.presence.workspace.repository === repository
  ) {
    return prior.presence;
  }
  return undefined;
}

export function sessionMeshPresenceFor(input: {
  prior?: { presence: SessionMeshPresenceInput; sourceKey: string };
  sourceKey: string;
  agentId: string;
  label?: string;
  sessionId: string;
  branch?: string;
  defaultBranch?: string;
  harness: SessionMeshHookEvent["harness"];
  expiresInSeconds: number;
  workspace: SessionMeshWorkspace;
  trace: SessionMeshTraceSubjects;
}): SessionMeshPresenceInput {
  const { prior, sourceKey, sessionId, branch, workspace, trace } = input;
  const carried = carryForward(prior, sourceKey, workspace.repository);
  const pullRequest =
    trace.pullRequest ??
    (carried?.lineage.branch === branch
      ? carried?.lineage.pullRequest
      : undefined);
  return sessionMeshPresenceValidator.parse({
    agentId: input.agentId,
    ...(input.label ? { label: input.label } : {}),
    harness: input.harness,
    capabilities: PRESENCE_CAPABILITIES,
    expiresInSeconds: input.expiresInSeconds,
    workspace: {
      ...workspace,
      paths: [
        ...new Set([...(carried?.workspace.paths ?? []), ...workspace.paths]),
      ].slice(-MAX_RETAINED_PATHS),
      symbols: [
        ...new Set([
          ...(carried?.workspace.symbols ?? []),
          ...workspace.symbols,
          ...trace.symbols,
        ]),
      ].slice(-MAX_RETAINED_SYMBOLS),
    },
    lineage: {
      sessionId,
      artifactIds: [
        ...new Set([
          ...(carried?.lineage.artifactIds ?? []),
          ...trace.artifactIds,
        ]),
      ].slice(-MAX_RETAINED_ARTIFACTS),
      blocksArtifactIds: carried?.lineage.blocksArtifactIds ?? [],
      ...(branch ? { branch } : {}),
      ...(input.defaultBranch ? { defaultBranch: input.defaultBranch } : {}),
      ...(pullRequest ? { pullRequest } : {}),
    },
  });
}

type RetainedPresence = {
  presence: SessionMeshPresenceInput;
  sourceKey: string;
  intent?: SessionMeshStatedIntent;
};
const MAX_RETAINED_SESSIONS = 500;

export class SessionMeshRetainedPresence {
  private readonly entries = new Map<string, RetainedPresence>();

  get(agentId: string): RetainedPresence | undefined {
    return this.entries.get(agentId);
  }

  remember(agentId: string, retained: RetainedPresence): void {
    this.entries.delete(agentId);
    this.entries.set(agentId, retained);
    for (const oldest of this.entries.keys()) {
      if (this.entries.size <= MAX_RETAINED_SESSIONS) {
        break;
      }
      this.entries.delete(oldest);
    }
  }

  forget(agentId: string): void {
    this.entries.delete(agentId);
  }
}

export function sessionMeshEventLineage(
  presence: SessionMeshPresenceInput,
  trace: SessionMeshTraceSubjects
): SessionMeshPresenceInput["lineage"] {
  const { pullRequest: _retained, ...lineage } = presence.lineage;
  return {
    ...lineage,
    artifactIds: trace.artifactIds,
    ...(trace.pullRequest ? { pullRequest: trace.pullRequest } : {}),
  };
}

export function sessionMeshRetainedIntent(
  prior: RetainedPresence | undefined,
  sourceKey: string
): SessionMeshStatedIntent | undefined {
  return prior?.sourceKey === sourceKey ? prior.intent : undefined;
}

export function sessionMeshEffectiveIntent(
  own: SessionMeshStatedIntent | undefined,
  sessionPrior: RetainedPresence | undefined,
  sourceKey: string
): SessionMeshStatedIntent | undefined {
  return own ?? sessionMeshRetainedIntent(sessionPrior, sourceKey);
}
