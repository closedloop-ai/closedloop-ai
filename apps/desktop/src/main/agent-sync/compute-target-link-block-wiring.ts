import {
  type ComputeTargetLinkBlockState,
  type ComputeTargetLinkBlockTracker,
  createComputeTargetLinkBlockTracker,
} from "./compute-target-link-block.js";
import type { SyncLaneBatchEmit } from "./sync-lane-cloud-health.js";

export type ComputeTargetLinkBlockWiring = {
  tracker: ComputeTargetLinkBlockTracker;
  observeSyncBatch: SyncLaneBatchEmit;
  read: () => ComputeTargetLinkBlockState | null;
};

export function createComputeTargetLinkBlockWiring(
  readOnlineComputeTargetId: () => string | null
): ComputeTargetLinkBlockWiring {
  const tracker = createComputeTargetLinkBlockTracker();
  return {
    observeSyncBatch: (event) =>
      tracker.observe(event, readOnlineComputeTargetId()),
    read: () => tracker.read(),
    tracker,
  };
}
