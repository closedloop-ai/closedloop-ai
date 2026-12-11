import type { Units, UsageRecord } from "./model.ts";

export const RebuildCause = {
  CacheMiss: "cache_miss",
  Compaction: "compaction",
  ModelChanged: "model_changed",
  PromptShapeChanged: "prompt_shape_changed",
} as const;
export type RebuildCause = (typeof RebuildCause)[keyof typeof RebuildCause];

export type CacheRebuild = {
  units: Units;
  inferred: true;
  causes: RebuildCause[];
  retainedIds?: readonly string[];
  idleMs?: number;
};

export function describeRebuild(
  units: Units,
  current: UsageRecord,
  previous: UsageRecord | undefined,
  context: { retainedIds?: readonly string[]; shapeChanged: boolean },
  compacted: boolean
): CacheRebuild {
  const causes: RebuildCause[] = [RebuildCause.CacheMiss];
  if (compacted) {
    causes.push(RebuildCause.Compaction);
  }
  if (current.model && previous?.model && current.model !== previous.model) {
    causes.push(RebuildCause.ModelChanged);
  }
  if (context.shapeChanged) {
    causes.push(RebuildCause.PromptShapeChanged);
  }
  const elapsed =
    current.time && previous?.time
      ? Date.parse(current.time) - Date.parse(previous.time)
      : undefined;
  return {
    units,
    inferred: true,
    causes,
    retainedIds: context.retainedIds,
    idleMs:
      elapsed !== undefined && Number.isSafeInteger(elapsed) && elapsed >= 0
        ? elapsed
        : undefined,
  };
}
