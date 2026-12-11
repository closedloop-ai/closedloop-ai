import type {
  PenseroDeliveryRow,
  PenseroPullRequestRef,
} from "./delivery-contract";
import { PenseroInteractionKind } from "./delivery-contract";
import { samePullRequestRef } from "./delivery-parse";

export const PullRequestResolution = {
  Direct: "direct",
  Interaction: "interaction",
  NoInteraction: "no_interaction",
  NoCounterpart: "no_counterpart",
  Ambiguous: "ambiguous",
} as const;
export type PullRequestResolution =
  (typeof PullRequestResolution)[keyof typeof PullRequestResolution];

export type InteractionEntry =
  | { readonly kind: "single"; readonly ref: PenseroPullRequestRef }
  | {
      readonly kind: "ambiguous";
      readonly refs: readonly PenseroPullRequestRef[];
    };

export type InteractionIndex = ReadonlyMap<string, InteractionEntry>;

export type ResolvedDeliveryRow = {
  readonly row: PenseroDeliveryRow;
  readonly pullRequest: PenseroPullRequestRef | null;
  readonly resolution: PullRequestResolution;
};

export function buildInteractionIndex(
  rows: readonly PenseroDeliveryRow[],
  seed?: InteractionIndex
): InteractionIndex {
  const observations: InteractionObservation[] = [];
  for (const row of rows) {
    if (
      !row.pullRequest ||
      row.interaction?.kind !== PenseroInteractionKind.PullRequest
    ) {
      continue;
    }
    observations.push({
      interactionId: row.interaction.id,
      ref: row.pullRequest,
    });
  }
  return indexInteractionObservations(observations, seed);
}

export function mergeInteractionIndexes(
  left: InteractionIndex,
  right: InteractionIndex
): InteractionIndex {
  const merged = new Map<string, InteractionEntry>(left);
  for (const [id, entry] of right) {
    if (entry.kind === "single") {
      addToIndex(merged, id, entry.ref);
      continue;
    }
    for (const ref of entry.refs) {
      addToIndex(merged, id, ref);
    }
  }
  return merged;
}

export function resolveDeliveryRow(
  row: PenseroDeliveryRow,
  index: InteractionIndex
): ResolvedDeliveryRow {
  if (row.interaction?.kind !== PenseroInteractionKind.PullRequest) {
    return {
      row,
      pullRequest: null,
      resolution: PullRequestResolution.NoInteraction,
    };
  }
  const entry = index.get(row.interaction.id);
  if (!entry) {
    return {
      row,
      pullRequest: null,
      resolution: PullRequestResolution.NoCounterpart,
    };
  }
  if (entry.kind === "ambiguous") {
    return {
      row,
      pullRequest: null,
      resolution: PullRequestResolution.Ambiguous,
    };
  }
  return {
    row,
    pullRequest: entry.ref,
    resolution: row.pullRequest
      ? PullRequestResolution.Direct
      : PullRequestResolution.Interaction,
  };
}

export function resolveDeliveryRows(
  rows: readonly PenseroDeliveryRow[],
  index: InteractionIndex
): ResolvedDeliveryRow[] {
  return rows.map((row) => resolveDeliveryRow(row, index));
}

export type InteractionObservation = {
  readonly interactionId: string;
  readonly ref: PenseroPullRequestRef;
};

export function indexInteractionObservations(
  observations: readonly InteractionObservation[],
  seed?: InteractionIndex
): InteractionIndex {
  const index = new Map<string, InteractionEntry>(seed ?? []);
  for (const observation of observations) {
    addToIndex(index, observation.interactionId, observation.ref);
  }
  return index;
}

function addToIndex(
  index: Map<string, InteractionEntry>,
  id: string,
  ref: PenseroPullRequestRef
): void {
  const existing = index.get(id);
  if (!existing) {
    index.set(id, { kind: "single", ref });
    return;
  }
  if (existing.kind === "single") {
    if (samePullRequestRef(existing.ref, ref)) {
      return;
    }
    index.set(id, { kind: "ambiguous", refs: [existing.ref, ref] });
    return;
  }
  if (existing.refs.some((known) => samePullRequestRef(known, ref))) {
    return;
  }
  index.set(id, { kind: "ambiguous", refs: [...existing.refs, ref] });
}
