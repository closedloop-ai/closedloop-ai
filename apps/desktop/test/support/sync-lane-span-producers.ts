import { SyncLane } from "@closedloop-ai/telemetry-contract/sync";

const LANE_EMITS_BATCH_SPANS: Record<SyncLane, boolean> = {
  [SyncLane.SessionMetadata]: true,
  [SyncLane.InvocationParts]: true,
  [SyncLane.TranscriptArchive]: true,
  [SyncLane.ComponentInventory]: true,
  [SyncLane.TraceComments]: false,
};

export const SPAN_PRODUCING_SYNC_LANES: readonly SyncLane[] = Object.values(
  SyncLane
).filter((lane) => LANE_EMITS_BATCH_SPANS[lane]);
