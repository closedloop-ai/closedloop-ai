import { GitHubPRState } from "@repo/api/src/types/github-status";
import type { SessionMeshTargetConflictState } from "@repo/database";
import { GitHubTargetMergeability } from "@repo/github/pull-request-target-mergeability";
import { describe, expect, it } from "vitest";
import {
  TARGET_CONFLICT_OBSERVATION_GAP_MS,
  transitionTargetConflictEpisode,
} from "./target-conflict-episodes";

const now = new Date("2026-12-04T12:00:00.000Z");

describe("prospective target-conflict episodes", () => {
  it("deduplicates first-seen warnings without claiming their onset was observed", () => {
    const first = transition(null, GitHubTargetMergeability.Conflicting);
    expect(first).toMatchObject({
      episodeStarted: false,
      episodeKey: "new-episode",
      coverageGap: true,
      complete: false,
    });
    const repeated = transition(state(), GitHubTargetMergeability.Conflicting);
    expect(repeated).toMatchObject({
      episodeStarted: false,
      episodeKey: "existing-episode",
      coverageGap: false,
      complete: true,
    });
  });

  it("clean closes an episode and a later warning begins another", () => {
    const clean = transition(state(), GitHubTargetMergeability.Clean);
    expect(clean).toMatchObject({
      episodeStarted: false,
      openEpisodeKey: null,
      openEpisodeStartedAt: null,
    });
    const warning = transition(
      state({
        lastState: GitHubTargetMergeability.Clean,
        openEpisodeKey: null,
        openEpisodeStartedAt: null,
      }),
      GitHubTargetMergeability.Conflicting
    );
    expect(warning).toMatchObject({
      episodeStarted: true,
      episodeKey: "new-episode",
    });
  });

  it("unknown is incomplete and cannot resolve or multiply an open warning", () => {
    const unknown = transition(state(), GitHubTargetMergeability.Unknown);
    expect(unknown).toMatchObject({
      episodeStarted: false,
      openEpisodeKey: "existing-episode",
      coverageGap: true,
      complete: false,
    });
    const resumed = transition(
      state({ gapSince: new Date(now.getTime() - 2000) }),
      GitHubTargetMergeability.Conflicting
    );
    expect(resumed).toMatchObject({
      episodeStarted: false,
      episodeKey: "existing-episode",
      coverageGap: true,
      complete: false,
    });
  });

  it("flags long observation gaps without inventing continuous conflict duration", () => {
    const result = transition(
      state({
        lastObservedAt: new Date(
          now.getTime() - TARGET_CONFLICT_OBSERVATION_GAP_MS - 1
        ),
      }),
      GitHubTargetMergeability.Conflicting
    );
    expect(result).toMatchObject({
      episodeStarted: false,
      coverageGap: true,
      complete: false,
    });
  });

  it("does not carry an old target's open episode onto another actual target", () => {
    const result = transitionTargetConflictEpisode({
      previous: state(),
      observedAt: now,
      targetRef: "release/customer",
      state: GitHubTargetMergeability.Conflicting,
      prState: GitHubPRState.Open,
      newEpisodeKey: "new-target-episode",
    });
    expect(result).toMatchObject({
      episodeStarted: false,
      episodeKey: "new-target-episode",
      coverageGap: true,
      complete: false,
    });
  });

  it.each([now, new Date(now.getTime() + 1000)])(
    "rejects replay/older probes after a newer observation %j",
    (lastObservedAt) => {
      expect(
        transition(state({ lastObservedAt }), GitHubTargetMergeability.Clean)
      ).toBeNull();
    }
  );

  it("a first actual clean observation is measured zero episodes", () => {
    expect(transition(null, GitHubTargetMergeability.Clean)).toMatchObject({
      episodeStarted: false,
      episodeKey: null,
      complete: true,
    });
  });

  it("rejects corrupt persisted evidence rather than publishing a plausible count", () => {
    expect(() =>
      transition(
        state({ lastState: "corrupt" }),
        GitHubTargetMergeability.Clean
      )
    ).toThrow("Invalid persisted");
    expect(() =>
      transition(
        state({ openEpisodeStartedAt: null }),
        GitHubTargetMergeability.Clean
      )
    ).toThrow("Invalid persisted");
  });

  it.each([GitHubPRState.Closed, GitHubPRState.Merged])(
    "ends an observed episode on %s without calling that clean or resolved",
    (prState) => {
      const closed = transitionTargetConflictEpisode({
        previous: state(),
        observedAt: now,
        targetRef: "main",
        state: GitHubTargetMergeability.Unknown,
        prState,
        newEpisodeKey: "unused",
      });
      expect(closed).toMatchObject({
        episodeStarted: false,
        openEpisodeKey: null,
        gapSince: null,
      });
      const reopened = transitionTargetConflictEpisode({
        previous: state({
          ...closed,
          lastPrState: prState,
          lastObservedAt: now,
          lastState: GitHubTargetMergeability.Unknown,
        }),
        observedAt: new Date(now.getTime() + 1000),
        targetRef: "main",
        state: GitHubTargetMergeability.Conflicting,
        prState: GitHubPRState.Open,
        newEpisodeKey: "reopened-episode",
      });
      expect(reopened).toMatchObject({
        episodeStarted: false,
        episodeKey: "reopened-episode",
        complete: false,
      });
    }
  );

  it.each([
    { lastState: GitHubTargetMergeability.Unknown },
    {
      lastState: GitHubTargetMergeability.Clean,
      gapSince: new Date(now.getTime() - 2000),
    },
    {
      lastState: GitHubTargetMergeability.Clean,
      lastObservedAt: new Date(
        now.getTime() - TARGET_CONFLICT_OBSERVATION_GAP_MS - 1
      ),
    },
  ])(
    "does not count an unknown or gapped onset as a known clean transition",
    (previous) => {
      expect(
        transition(
          state({
            ...previous,
            openEpisodeKey: null,
            openEpisodeStartedAt: null,
          }),
          GitHubTargetMergeability.Conflicting
        )
      ).toMatchObject({
        episodeStarted: false,
        episodeKey: "new-episode",
        complete: false,
      });
    }
  );
});

function transition(
  previous: SessionMeshTargetConflictState | null,
  value: GitHubTargetMergeability
) {
  return transitionTargetConflictEpisode({
    previous,
    observedAt: now,
    targetRef: "main",
    state: value,
    prState: GitHubPRState.Open,
    newEpisodeKey: "new-episode",
  });
}

function state(
  overrides: Partial<SessionMeshTargetConflictState> = {}
): SessionMeshTargetConflictState {
  return {
    id: "state-id",
    organizationId: "org-id",
    pullRequestDetailId: "pr-id",
    targetRef: "main",
    headSha: "head-sha",
    targetSha: "target-sha",
    lastState: GitHubTargetMergeability.Conflicting,
    lastPrState: GitHubPRState.Open,
    lastObservedAt: new Date(now.getTime() - 1000),
    coverageStartedAt: new Date(now.getTime() - 1000),
    openEpisodeKey: "existing-episode",
    openEpisodeStartedAt: new Date(now.getTime() - 1000),
    gapSince: null,
    ...overrides,
  };
}
