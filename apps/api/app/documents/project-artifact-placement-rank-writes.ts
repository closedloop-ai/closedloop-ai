import {
  POSTGRES_INT4_MAX,
  POSTGRES_INT4_MIN,
} from "@closedloop-ai/loops-api/column-limits";
import { STACK_RANK_GAP } from "@/app/documents/document-sort-order";
import { parseNeighborhoodKey } from "@/app/documents/project-artifact-placement-helpers";
import {
  effectiveSortOrder,
  type PlacementState,
  siblingsFor,
} from "@/app/documents/project-artifact-placement-service-support";

export type PlacementRankWrite = {
  artifactId: string;
  parentId: string | null;
  sortOrder: number;
};

export function neighborhoodRankOrders(
  state: PlacementState,
  neighborhoodKeys: Iterable<string>,
  sourceArtifactIds: readonly string[]
): Map<string, string[]> {
  const sources = new Set(sourceArtifactIds);
  return new Map(
    [...neighborhoodKeys].map((key) => {
      const [projectId, parentId] = parseNeighborhoodKey(key);
      return [
        key,
        siblingsFor(state, projectId, parentId).filter(
          (artifactId) => !sources.has(artifactId)
        ),
      ];
    })
  );
}

export function placementRankWrites(
  state: PlacementState,
  rankOrders: ReadonlyMap<string, readonly string[]>,
  sourceArtifactIds: readonly string[]
): PlacementRankWrite[] {
  const placedIds = new Set(sourceArtifactIds);
  const currentRank = (artifactId: string) => {
    const artifact = state.artifactsById.get(artifactId);
    return artifact ? effectiveSortOrder(state, artifact) : null;
  };
  return [...rankOrders].flatMap(([key, order]) => {
    const [, parentId] = parseNeighborhoodKey(key);
    const writes =
      gapRanks(order, placedIds, currentRank) ??
      denseRanks(order, placedIds, currentRank);
    return [...writes].map(([artifactId, sortOrder]) => ({
      artifactId,
      parentId,
      sortOrder,
    }));
  });
}

function gapRanks(
  order: readonly string[],
  placedIds: ReadonlySet<string>,
  currentRank: (artifactId: string) => number | null
): Map<string, number> | null {
  const start = order.findIndex((artifactId) => placedIds.has(artifactId));
  if (start === -1) {
    return new Map();
  }
  const run = order
    .slice(start)
    .filter((artifactId) => placedIds.has(artifactId));
  const predecessor = order.at(start - 1);
  const successor = order.at(start + run.length);
  const lower =
    start > 0 && predecessor !== undefined
      ? currentRank(predecessor)
      : undefined;
  const upper = successor === undefined ? null : currentRank(successor);
  if (lower === null) {
    return null;
  }
  const values = runValues(run.length, lower, upper);
  if (
    !values ||
    values.some(
      (value) => value > POSTGRES_INT4_MAX || value < POSTGRES_INT4_MIN
    )
  ) {
    return null;
  }
  return new Map(run.map((artifactId, index) => [artifactId, values[index]]));
}

function runValues(
  count: number,
  lower: number | undefined,
  upper: number | null
): number[] | null {
  const indexes = Array.from({ length: count }, (_, index) => index);
  if (lower === undefined) {
    if (upper === null) {
      return indexes.map((index) => index * STACK_RANK_GAP);
    }
    return indexes.map((index) => upper - (count - index) * STACK_RANK_GAP);
  }
  if (upper === null) {
    return indexes.map((index) => lower + (index + 1) * STACK_RANK_GAP);
  }
  if (upper - lower <= count) {
    return null;
  }
  return indexes.map(
    (index) => lower + Math.floor(((upper - lower) * (index + 1)) / (count + 1))
  );
}

function denseRanks(
  order: readonly string[],
  placedIds: ReadonlySet<string>,
  currentRank: (artifactId: string) => number | null
): Map<string, number> {
  const ranks = new Map<string, number>();
  order.forEach((artifactId, index) => {
    const sortOrder = index * STACK_RANK_GAP;
    if (placedIds.has(artifactId) || currentRank(artifactId) !== sortOrder) {
      ranks.set(artifactId, sortOrder);
    }
  });
  return ranks;
}
