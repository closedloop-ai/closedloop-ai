import type {
  SyncedArtifactRef,
  SyncedBranchArtifactRef,
  SyncedPullRequestArtifactRef,
} from "@repo/api/src/types/session-artifact-link";
import {
  ArtifactRefTargetKind,
  PROSE_MENTION_REF_METHODS,
} from "@repo/api/src/types/session-artifact-link";

export function collectBranchRefs(
  artifactRefs: SyncedArtifactRef[] | undefined
): SyncedBranchArtifactRef[] {
  if (!artifactRefs) {
    return [];
  }
  return artifactRefs.filter(
    (ref): ref is SyncedBranchArtifactRef =>
      ref.kind === ArtifactRefTargetKind.Branch &&
      ref.monitoredActivityOnly !== true
  );
}

export function collectPullRequestRefs(
  artifactRefs: SyncedArtifactRef[] | undefined
): SyncedPullRequestArtifactRef[] {
  if (!artifactRefs) {
    return [];
  }
  return artifactRefs.filter(
    (ref): ref is SyncedPullRequestArtifactRef =>
      ref.kind === ArtifactRefTargetKind.PullRequest &&
      ref.monitoredActivityOnly !== true
  );
}

export function collectProviderVerifiablePullRequestRefs(
  artifactRefs: SyncedArtifactRef[] | undefined
): SyncedPullRequestArtifactRef[] {
  return collectPullRequestRefs(artifactRefs).filter(
    (ref) => !isProseRepositoryMention(ref)
  );
}

export function isProseRepositoryMention(
  ref: Pick<SyncedBranchArtifactRef | SyncedPullRequestArtifactRef, "method">
): boolean {
  return PROSE_MENTION_REF_METHODS.has(ref.method);
}
