import { z } from "zod";
import { CloudReadLaneNotApplicableReason } from "../../shared/cloud-read-lane-applicability";
import type {
  CloudReadLaneReadiness,
  CloudReadReadinessSnapshot,
  CloudSyncBacklog,
  ResolveCloudSyncBacklogOptions,
} from "../../shared/cloud-read-readiness-contract";
import { resolveCloudSyncBacklog } from "../../shared/cloud-read-readiness-contract";
import {
  classifyLaneDrainState,
  SYNC_LANE_IDS,
  SyncLaneDeadLetteredBasis,
  SyncLaneDrainState,
} from "../../shared/sync-burndown-contract";

const countSchema = z.number().int().nonnegative();

const laneShape = {
  lane: z.string().refine((lane) => lane.trim().length > 0, "lane id is blank"),
  state: z.enum(SyncLaneDrainState),
  itemsRemaining: countSchema.nullable(),
  itemsRemainingIsLowerBound: z.boolean(),
  deadLetteredCount: countSchema,
  deadLetteredBasis: z.enum(SyncLaneDeadLetteredBasis).nullish(),
  resumeBlocked: z
    .boolean()
    .nullish()
    .transform((blocked) => blocked ?? false),
  unmeasuredRows: countSchema,
  notApplicableReason: z
    .enum(CloudReadLaneNotApplicableReason)
    .nullish()
    .transform((reason) => reason ?? null),
  parkedCount: countSchema.nullish().transform((count) => count ?? null),
} satisfies Record<keyof CloudReadLaneReadiness, z.ZodTypeAny>;

function laneCountsMatchState(lane: z.infer<typeof rawLaneSchema>): boolean {
  if (
    lane.state === SyncLaneDrainState.NeverStarted ||
    lane.state === SyncLaneDrainState.IdleNotRunning
  ) {
    return true;
  }
  return (
    classifyLaneDrainState({
      started: true,
      gateOpen: true,
      resumeBlocked: lane.resumeBlocked,
      itemsRemaining: lane.itemsRemaining,
      deadLetteredCount: lane.deadLetteredCount,
      deadLetteredBasis: lane.deadLetteredBasis ?? null,
      unmeasuredRows: lane.unmeasuredRows,
    }) === lane.state
  );
}

const rawLaneSchema = z.object(laneShape);

const laneSchema = rawLaneSchema
  .refine(
    laneCountsMatchState,
    "lane state and counts must be a combination classifyLaneDrainState can emit"
  )
  .transform(
    (lane): CloudReadLaneReadiness => ({
      ...lane,
      deadLetteredBasis:
        lane.deadLetteredBasis ?? SyncLaneDeadLetteredBasis.Unmeasured,
    })
  );

const lanesSchema = z.array(laneSchema).refine((lanes) => {
  if (lanes.length === 0) {
    return true;
  }
  const seen = new Set(lanes.map((lane) => lane.lane));
  return (
    seen.size === lanes.length &&
    SYNC_LANE_IDS.every((laneId) => seen.has(laneId))
  );
}, "lanes must be empty or carry each known sync lane exactly once, and no lane twice");

const snapshotShape = {
  sampledAtIso: z.string().min(1).nullable(),
  importComplete: z.boolean(),
  lanes: lanesSchema,
} satisfies Record<keyof CloudReadReadinessSnapshot, z.ZodTypeAny>;

const readinessSnapshotSchema = z.object(snapshotShape);

export function parseCloudReadReadinessBacklog(
  value: unknown,
  options: ResolveCloudSyncBacklogOptions = {}
): CloudSyncBacklog {
  return resolveCloudSyncBacklog(
    parseCloudReadReadinessSnapshot(value),
    options
  );
}

function parseCloudReadReadinessSnapshot(
  value: unknown
): CloudReadReadinessSnapshot | null {
  if (value === undefined || value === null) {
    return null;
  }
  const parsed = readinessSnapshotSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
