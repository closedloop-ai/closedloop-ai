import {
  type BranchPhaseAttributionSegment,
  BranchVisibleLifecyclePhase,
  type BranchVisibleLifecyclePhase as VisiblePhase,
} from "@repo/api/src/types/branch-phase-attribution";

export type WaterfallSegment = {
  durationMs: number;
  type: VisiblePhase | "idle";
};

const PHASE_PRECEDENCE: readonly VisiblePhase[] = [
  BranchVisibleLifecyclePhase.Rework,
  BranchVisibleLifecyclePhase.Review,
  BranchVisibleLifecyclePhase.Build,
];

type PhaseEdge = {
  atMs: number;
  delta: number;
  phase: VisiblePhase;
};

export function visibleOutcomeSegments(
  source: readonly BranchPhaseAttributionSegment[],
  startMs: number,
  endMs: number
): WaterfallSegment[] {
  const edges = clippedPhaseEdges(source, startMs, endMs);
  const boundaries = [
    ...new Set([startMs, endMs, ...edges.map((edge) => edge.atMs)]),
  ].sort(ascending);
  const active = new Map<VisiblePhase, number>();
  const result: WaterfallSegment[] = [];
  let next = 0;
  for (let index = 0; index < boundaries.length - 1; index += 1) {
    const start = boundaries[index];
    const end = boundaries[index + 1];
    if (!(start !== undefined && end !== undefined && end > start)) {
      continue;
    }
    while (next < edges.length) {
      const edge = edges[next];
      if (!edge || edge.atMs > start) {
        break;
      }
      active.set(edge.phase, (active.get(edge.phase) ?? 0) + edge.delta);
      next += 1;
    }
    appendSegment(result, dominantPhase(active) ?? "idle", end - start);
  }
  return result;
}

function clippedPhaseEdges(
  source: readonly BranchPhaseAttributionSegment[],
  startMs: number,
  endMs: number
): PhaseEdge[] {
  const edges: PhaseEdge[] = [];
  for (const segment of source) {
    const start = Math.max(startMs, segment.startMs);
    const end = Math.min(endMs, segment.endMs);
    if (end > start) {
      edges.push(
        { atMs: start, delta: 1, phase: segment.phase },
        { atMs: end, delta: -1, phase: segment.phase }
      );
    }
  }
  return edges.sort((left, right) => left.atMs - right.atMs);
}

function dominantPhase(
  active: ReadonlyMap<VisiblePhase, number>
): VisiblePhase | undefined {
  for (const phase of PHASE_PRECEDENCE) {
    if ((active.get(phase) ?? 0) > 0) {
      return phase;
    }
  }
  return undefined;
}

function appendSegment(
  target: WaterfallSegment[],
  type: WaterfallSegment["type"],
  durationMs: number
): void {
  const previous = target.at(-1);
  if (previous?.type === type) {
    previous.durationMs += durationMs;
  } else {
    target.push({ durationMs, type });
  }
}

function ascending(left: number, right: number): number {
  return left - right;
}
