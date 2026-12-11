import { GitHubPRState } from "@repo/api/src/types/github-status";
import type { SessionMeshTargetConflictState } from "@repo/database";
import { GitHubTargetMergeability } from "@repo/github/pull-request-target-mergeability";

export const TARGET_CONFLICT_OBSERVATION_GAP_MS = 15 * 60 * 1000;

export function transitionTargetConflictEpisode(input: {
  previous: SessionMeshTargetConflictState | null;
  observedAt: Date;
  targetRef: string;
  state: GitHubTargetMergeability;
  prState: GitHubPRState;
  newEpisodeKey: string;
}) {
  const { previous, observedAt, targetRef, state } = input;
  if (previous) {
    validateStoredConflictState(previous);
  }
  if (previous && previous.lastObservedAt.getTime() >= observedAt.getTime()) {
    return null;
  }
  const sameTarget = previous?.targetRef === targetRef;
  const longGap = Boolean(
    previous &&
      observedAt.getTime() - previous.lastObservedAt.getTime() >
        TARGET_CONFLICT_OBSERVATION_GAP_MS
  );
  let openEpisodeKey = sameTarget ? previous.openEpisodeKey : null;
  let openEpisodeStartedAt = sameTarget ? previous.openEpisodeStartedAt : null;
  const opensWarning =
    input.prState === GitHubPRState.Open &&
    state === GitHubTargetMergeability.Conflicting &&
    openEpisodeKey === null;
  const knownCleanTransition = followsObservedClean(previous, targetRef);
  const coverageGap = Boolean(
    longGap ||
      previous?.gapSince ||
      (previous && !sameTarget) ||
      state === GitHubTargetMergeability.Unknown ||
      (opensWarning && !knownCleanTransition)
  );
  const episodeStarted = opensWarning && knownCleanTransition && !coverageGap;
  if (opensWarning) {
    openEpisodeKey = input.newEpisodeKey;
    openEpisodeStartedAt = observedAt;
  }
  const episodeKey = openEpisodeKey;
  let gapSince = previous?.gapSince ?? null;
  if (state === GitHubTargetMergeability.Unknown) {
    gapSince ??= previous?.lastObservedAt ?? observedAt;
  } else {
    gapSince = null;
  }
  if (
    input.prState !== GitHubPRState.Open ||
    state === GitHubTargetMergeability.Clean
  ) {
    openEpisodeKey = null;
    openEpisodeStartedAt = null;
  }
  if (input.prState !== GitHubPRState.Open) {
    gapSince = null;
  }
  return {
    episodeStarted,
    episodeKey,
    coverageGap,
    openEpisodeKey,
    openEpisodeStartedAt,
    gapSince,
    complete: !coverageGap && state !== GitHubTargetMergeability.Unknown,
  };
}

function validateStoredConflictState(previous: SessionMeshTargetConflictState) {
  if (
    !(
      Object.values(GitHubTargetMergeability).some(
        (value) => value === previous.lastState
      ) &&
      Object.values(GitHubPRState).some(
        (value) => value === previous.lastPrState
      )
    ) ||
    (previous.openEpisodeKey === null) !==
      (previous.openEpisodeStartedAt === null) ||
    (previous.lastState === GitHubTargetMergeability.Clean &&
      previous.openEpisodeKey !== null) ||
    (previous.lastPrState !== GitHubPRState.Open &&
      previous.openEpisodeKey !== null)
  ) {
    throw new TargetConflictEvidenceError();
  }
}

export class TargetConflictEvidenceError extends Error {
  constructor() {
    super("Invalid persisted target-conflict episode evidence");
    this.name = "TargetConflictEvidenceError";
  }
}

function followsObservedClean(
  previous: SessionMeshTargetConflictState | null,
  targetRef: string
) {
  return (
    previous?.targetRef === targetRef &&
    previous.lastPrState === GitHubPRState.Open &&
    previous.lastState === GitHubTargetMergeability.Clean
  );
}
