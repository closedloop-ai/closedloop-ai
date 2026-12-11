import type { NormalizedArtifactStatus } from "./artifact-status.js";
import {
  ARTIFACT_STATUS_DETAIL,
  ARTIFACT_STATUS_ROOT,
} from "./artifact-status.ts";
import {
  ARTIFACT_STATUS_DETAIL_LABELS,
  ARTIFACT_STATUS_DISPLAY_LABELS,
} from "./artifact-status-display.ts";
import {
  compareListQueryText,
  ListQueryTextOrdering,
} from "./list-query-ordering-semantics.ts";

export function artifactStatusLabelRankOrNull(
  normalized:
    | Pick<NormalizedArtifactStatus, "root" | "detail">
    | null
    | undefined
): number | null {
  if (!normalized) {
    return null;
  }
  const rootLabel = ownLabel(ARTIFACT_STATUS_ROOT_LABELS, normalized.root);
  if (rootLabel === undefined) {
    return null;
  }
  const detailLabel =
    ownLabel(ARTIFACT_STATUS_DETAIL_LABELS, normalized.detail) ?? "";
  return LABEL_RANKS.get(labelKey(rootLabel, detailLabel)) ?? null;
}

export function artifactStatusLabelRanksFor(
  mapping: Readonly<
    Record<string, Pick<NormalizedArtifactStatus, "root" | "detail">>
  >
): ReadonlyMap<string, number> {
  const ranks = new Map<string, number>();
  for (const [status, normalized] of Object.entries(mapping)) {
    const rank = artifactStatusLabelRankOrNull(normalized);
    if (rank !== null) {
      ranks.set(status, rank);
    }
  }
  return ranks;
}

const ARTIFACT_STATUS_ROOT_LABELS: Readonly<Record<string, string>> =
  Object.freeze(
    Object.fromEntries(
      Object.values(ARTIFACT_STATUS_ROOT).map((root) => [
        root,
        ARTIFACT_STATUS_DISPLAY_LABELS[root],
      ])
    )
  );

function ownLabel(
  labels: Readonly<Record<string, string>>,
  key: string | null | undefined
): string | undefined {
  return key != null && Object.hasOwn(labels, key) ? labels[key] : undefined;
}

function labelKey(rootLabel: string, detailLabel: string): string {
  return `${rootLabel}\u0000${detailLabel}`;
}

function compareLabelPairs(
  left: readonly [string, string],
  right: readonly [string, string]
): number {
  return (
    compareListQueryText(left[0], right[0], ListQueryTextOrdering.Collated) ||
    compareListQueryText(left[1], right[1], ListQueryTextOrdering.Collated)
  );
}

function buildLabelRanks(): ReadonlyMap<string, number> {
  const detailLabels = [
    "",
    ...Object.values(ARTIFACT_STATUS_DETAIL).map(
      (detail) => ARTIFACT_STATUS_DETAIL_LABELS[detail]
    ),
  ];
  const pairs = Object.values(ARTIFACT_STATUS_ROOT_LABELS).flatMap(
    (rootLabel) =>
      detailLabels.map((detailLabel) => [rootLabel, detailLabel] as const)
  );
  pairs.sort(compareLabelPairs);
  const ranks = new Map<string, number>();
  let rank = -1;
  let previous: readonly [string, string] | undefined;
  for (const pair of pairs) {
    if (previous === undefined || compareLabelPairs(previous, pair) !== 0) {
      rank += 1;
    }
    ranks.set(labelKey(pair[0], pair[1]), rank);
    previous = pair;
  }
  return ranks;
}

const LABEL_RANKS = buildLabelRanks();
