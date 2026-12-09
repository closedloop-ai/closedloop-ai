/**
 * ISS-14597: a session's `artifactRefs` paged across sync parts, for a session
 * whose refs no longer fit on every part. Page 0 (`artifactRefsPaginated:
 * false`) replaces the session's ref-derived links; each later page adds to
 * them. Every other part of the split omits `artifactRefs`, the cloud's "this
 * part makes no claim".
 */
import { normalizeRepoFullName } from "@repo/api/src/types/branch";
import {
  ArtifactRefTargetKind,
  type SyncedArtifactRef,
} from "@repo/api/src/types/session-artifact-link";
import { appendPaginatedChunks } from "./agent-session-sync-chunk-packer.js";
import type { SyncPayloadSizer } from "./agent-session-sync-compression.js";
import type { SyncedAgentSession } from "./agent-session-sync-contract.js";
import { sessionWithoutMonitoredActivity } from "./monitored-activity-sync-pages.js";

/**
 * The commit lane links a commit to a branch row an earlier page may have
 * created, and defers it when that row is missing, so branches page first and
 * commits last.
 */
const PAGE_ORDER: Record<ArtifactRefTargetKind, number> = {
  [ArtifactRefTargetKind.Branch]: 0,
  [ArtifactRefTargetKind.PullRequest]: 1,
  [ArtifactRefTargetKind.ClosedloopArtifact]: 2,
  [ArtifactRefTargetKind.StorybookStory]: 3,
  [ArtifactRefTargetKind.Commit]: 4,
};

/**
 * The session's refs grouped by target, in page order. A unit never splits:
 * the cloud folds the refs of one target into one link per part, and a later
 * part's write would overwrite what an earlier part folded.
 */
export function artifactRefPageUnits(
  refs: readonly SyncedArtifactRef[]
): SyncedArtifactRef[][] {
  const byTarget = new Map<string, SyncedArtifactRef[]>();
  for (const ref of refs) {
    const key = artifactRefTargetKey(ref);
    const unit = byTarget.get(key);
    if (unit) {
      unit.push(ref);
    } else {
      byTarget.set(key, [ref]);
    }
  }
  return [...byTarget.values()].sort(
    (left, right) => PAGE_ORDER[left[0].kind] - PAGE_ORDER[right[0].kind]
  );
}

/**
 * Pack the session's refs into pages after the parts already built, when this
 * split pages them. False when a ref unit fits no part, which leaves the split with no valid shape. When
 * the monitored carriers ride their own pages, the ref pages carry the refs
 * without them.
 */
export function appendArtifactRefPages(
  chunks: SyncedAgentSession[],
  session: SyncedAgentSession,
  options: {
    paginate: boolean;
    carriersPaged: boolean;
    buildPage: (slice: SyncedArtifactRef[][]) => SyncedAgentSession;
    maxBytes: number;
    sizer: SyncPayloadSizer;
    maxDecompressedBytes: number;
  }
): boolean {
  if (!options.paginate) {
    return true;
  }
  const source = options.carriersPaged
    ? sessionWithoutMonitoredActivity(session)
    : session;
  return appendPaginatedChunks(
    chunks,
    artifactRefPageUnits(source.artifactRefs ?? []),
    options.maxBytes,
    options.buildPage,
    options.sizer,
    options.maxDecompressedBytes
  );
}

/**
 * Settle the marker on a split's ref pages, in place: the first keeps `false`,
 * every later one becomes `true`. Applied after packing because the packer
 * builds an empty chunk to measure before it fills one.
 */
export function markArtifactRefContinuations(
  chunks: SyncedAgentSession[]
): void {
  const pages = chunks.filter((chunk) => chunk.artifactRefsPaginated === false);
  for (const continuation of pages.slice(1)) {
    continuation.artifactRefsPaginated = true;
  }
}

function artifactRefTargetKey(ref: SyncedArtifactRef): string {
  switch (ref.kind) {
    case ArtifactRefTargetKind.ClosedloopArtifact:
      return JSON.stringify([ref.kind, ref.slug]);
    case ArtifactRefTargetKind.Branch:
      return JSON.stringify([
        ref.kind,
        normalizeRepoFullName(ref.repositoryFullName),
        ref.branchName,
      ]);
    case ArtifactRefTargetKind.PullRequest:
      return JSON.stringify([
        ref.kind,
        normalizeRepoFullName(ref.repositoryFullName),
        ref.prNumber,
      ]);
    case ArtifactRefTargetKind.Commit:
      return JSON.stringify([
        ref.kind,
        normalizeRepoFullName(ref.repositoryFullName),
        ref.sha,
      ]);
    case ArtifactRefTargetKind.StorybookStory:
      return JSON.stringify([ref.kind, ref.storyId, ref.branchName ?? null]);
    default:
      return assertNever(ref);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unhandled artifact ref: ${JSON.stringify(value)}`);
}
