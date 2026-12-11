import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import {
  ArtifactRefTargetKind,
  PROSE_MENTION_REF_METHODS,
  SessionPrRelationType,
  type SyncedArtifactRef,
  type SyncedSessionPrRef,
  sessionPrIdentityKey,
} from "@repo/api/src/types/session-artifact-link";

export type SessionPrRefWithMethod = SyncedSessionPrRef & { method?: string };

export function proseDerivedSessionPrRefs(
  artifactRefs: readonly SyncedArtifactRef[] | undefined,
  commandDerivedRefs: readonly SyncedSessionPrRef[] | undefined
): SessionPrRefWithMethod[] {
  if (!artifactRefs || artifactRefs.length === 0) {
    return [];
  }
  const claimed = new Set(
    (commandDerivedRefs ?? []).map((ref) =>
      sessionPrIdentityKey(ref.repositoryFullName, ref.prNumber)
    )
  );
  const byIdentity = new Map<string, SessionPrRefWithMethod>();
  for (const ref of artifactRefs) {
    if (
      ref.kind !== ArtifactRefTargetKind.PullRequest ||
      !PROSE_MENTION_REF_METHODS.has(ref.method)
    ) {
      continue;
    }
    const identity = sessionPrIdentityKey(ref.repositoryFullName, ref.prNumber);
    if (claimed.has(identity) || byIdentity.has(identity)) {
      continue;
    }
    byIdentity.set(identity, {
      repositoryFullName: ref.repositoryFullName,
      prNumber: ref.prNumber,
      relationType: SessionPrRelationType.Referenced,
      method: ref.method,
    });
  }
  return [...byIdentity.values()];
}

export function withProseDerivedPrRefs(
  session: SyncedAgentSession
): SessionPrRefWithMethod[] | undefined {
  if (session.prRefs === undefined) {
    return undefined;
  }
  return [
    ...session.prRefs,
    ...proseDerivedSessionPrRefs(session.artifactRefs, session.prRefs),
  ];
}
