import { ACTIVITY_PHASE } from "@repo/api/src/types/activity-phase";
import {
  type ArtifactRefRelation,
  ArtifactRefTargetKind,
} from "@repo/api/src/types/session-artifact-link";
import type { WorkItemOccurrence } from "../collectors/parsing/work-item-occurrences.js";

export type SegmentSpan = {
  id: string;
  startMs: number;
  endMs: number;
  phase: string;
};

export type WorkItemCandidate = {
  slug: string | null;
  kind: ArtifactRefTargetKind;
  relation: ArtifactRefRelation;
  isPrimary: boolean;
  occurredAtMs: number | null;
  prNumber: number | null;
  branchName: string | null;
  repoFullName: string | null;
};

export const WORK_ITEM_REF_INCLUDE_PR_BRANCH_FALLBACK = false;

const KIND_PRIORITY: Record<string, number> = {
  [ArtifactRefTargetKind.ClosedloopArtifact]: 0,
  [ArtifactRefTargetKind.PullRequest]: 1,
  [ArtifactRefTargetKind.Branch]: 2,
};

function isInScopeKind(
  kind: ArtifactRefTargetKind,
  includePrBranch: boolean
): boolean {
  if (kind === ArtifactRefTargetKind.ClosedloopArtifact) {
    return true;
  }
  return (
    includePrBranch &&
    (kind === ArtifactRefTargetKind.PullRequest ||
      kind === ArtifactRefTargetKind.Branch)
  );
}

const WORK_ITEM_SLUG_RE = /^(FEA|PLN|PRD)-\d+$/;

function refValue(candidate: WorkItemCandidate): string | null {
  switch (candidate.kind) {
    case ArtifactRefTargetKind.ClosedloopArtifact:
      return candidate.slug && WORK_ITEM_SLUG_RE.test(candidate.slug)
        ? candidate.slug
        : null;
    case ArtifactRefTargetKind.PullRequest:
      return candidate.repoFullName && candidate.prNumber != null
        ? `${candidate.repoFullName}#${candidate.prNumber}`
        : null;
    case ArtifactRefTargetKind.Branch:
      return candidate.branchName;
    default:
      return null;
  }
}

function compareStrings(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  return a > b ? 1 : 0;
}

function compareCandidates(
  a: WorkItemCandidate,
  aValue: string,
  b: WorkItemCandidate,
  bValue: string
): number {
  const kindDelta =
    (KIND_PRIORITY[a.kind] ?? Number.POSITIVE_INFINITY) -
    (KIND_PRIORITY[b.kind] ?? Number.POSITIVE_INFINITY);
  if (kindDelta !== 0) {
    return kindDelta;
  }
  if (a.isPrimary !== b.isPrimary) {
    return a.isPrimary ? -1 : 1;
  }
  return compareStrings(aValue, bValue);
}

type UsableCandidate = { candidate: WorkItemCandidate; value: string };

function usableCandidates(
  candidates: readonly WorkItemCandidate[],
  includePrBranch: boolean
): UsableCandidate[] {
  const usable: UsableCandidate[] = [];
  for (const candidate of candidates) {
    if (!isInScopeKind(candidate.kind, includePrBranch)) {
      continue;
    }
    const value = refValue(candidate);
    if (value !== null) {
      usable.push({ candidate, value });
    }
  }
  return usable.sort((a, b) =>
    compareCandidates(a.candidate, a.value, b.candidate, b.value)
  );
}

function scopedRef(
  segment: SegmentSpan,
  scoped: readonly UsableCandidate[]
): string | null {
  for (const { candidate, value } of scoped) {
    const ms = candidate.occurredAtMs;
    if (ms !== null && ms >= segment.startMs && ms < segment.endMs) {
      return value;
    }
  }
  return null;
}

function dominantOccurrence(
  segment: SegmentSpan,
  occurrences: readonly WorkItemOccurrence[],
  linked: ReadonlySet<string>
): string | null {
  const counts = new Map<string, number>();
  for (const occurrence of occurrences) {
    if (
      occurrence.occurredAtMs < segment.startMs ||
      occurrence.occurredAtMs >= segment.endMs ||
      !linked.has(occurrence.slug)
    ) {
      continue;
    }
    counts.set(occurrence.slug, (counts.get(occurrence.slug) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const [slug, count] of counts) {
    if (
      count > bestCount ||
      (count === bestCount && best !== null && slug < best)
    ) {
      best = slug;
      bestCount = count;
    }
  }
  return best;
}

function resolveFromOccurrences(
  segments: readonly SegmentSpan[],
  occurrences: readonly WorkItemOccurrence[],
  linked: ReadonlySet<string>
): Map<string, string | null> {
  const ordered = [...segments].sort(
    (a, b) => a.startMs - b.startMs || compareStrings(a.id, b.id)
  );
  const result = new Map<string, string | null>();
  let carried: string | null = null;
  let carriedAtMs = Number.POSITIVE_INFINITY;
  for (const occurrence of occurrences) {
    if (!linked.has(occurrence.slug)) {
      continue;
    }
    if (
      occurrence.occurredAtMs < carriedAtMs ||
      (occurrence.occurredAtMs === carriedAtMs &&
        carried !== null &&
        occurrence.slug < carried)
    ) {
      carried = occurrence.slug;
      carriedAtMs = occurrence.occurredAtMs;
    }
  }
  for (const segment of ordered) {
    if (segment.phase === ACTIVITY_PHASE.Idle) {
      result.set(segment.id, null);
      continue;
    }
    const dominant = dominantOccurrence(segment, occurrences, linked);
    if (dominant !== null) {
      carried = dominant;
    }
    result.set(segment.id, carried);
  }
  return result;
}

export function resolveSegmentWorkItemRefs(
  segments: readonly SegmentSpan[],
  candidates: readonly WorkItemCandidate[],
  occurrences: readonly WorkItemOccurrence[],
  options: { includePrBranchFallback?: boolean } = {}
): Map<string, string | null> {
  const includePrBranch =
    options.includePrBranchFallback ?? WORK_ITEM_REF_INCLUDE_PR_BRANCH_FALLBACK;
  const usable = usableCandidates(candidates, includePrBranch);
  const linked = new Set<string>();
  for (const { candidate, value } of usable) {
    if (candidate.kind === ArtifactRefTargetKind.ClosedloopArtifact) {
      linked.add(value);
    }
  }
  if (
    linked.size > 0 &&
    occurrences.some((occurrence) => linked.has(occurrence.slug))
  ) {
    return resolveFromOccurrences(segments, occurrences, linked);
  }
  const sessionRef =
    usable.find((u) => u.candidate.occurredAtMs === null)?.value ?? null;
  const scoped = usable.filter((u) => u.candidate.occurredAtMs !== null);
  const result = new Map<string, string | null>();
  for (const segment of segments) {
    if (segment.phase === ACTIVITY_PHASE.Idle) {
      result.set(segment.id, null);
      continue;
    }
    const scopedMatch = scoped.length > 0 ? scopedRef(segment, scoped) : null;
    result.set(segment.id, scopedMatch ?? sessionRef);
  }
  return result;
}
