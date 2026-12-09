import { ACTIVITY_SEGMENT_BACKFILL_STORE_OP } from "../activity-segment-backfill-contract.js";
import { ARTIFACT_LINK_BACKFILL_STORE_OP } from "../artifact-link-backfill-contract.js";
import { DEFINITION_WRITE_BACKFILL_STORE_OP } from "../definition-write-backfill-contract.js";
import { SESSION_LIST_TRACE_BACKFILL_STORE_OP } from "../session-list-trace-maintenance-contract.js";
import { BOUNDED_READ_OPS } from "./db-host-op-lane-registry.js";
import {
  type AdmissionGate,
  type BoundedLaneTiming,
  type BoundedOpLane,
  createBoundedOpLane,
  createHeavyOpGate,
} from "./heavy-op-gate.js";

export const HEAVY_STORE_OPS: ReadonlySet<string> = new Set<string>([
  ARTIFACT_LINK_BACKFILL_STORE_OP,
  ACTIVITY_SEGMENT_BACKFILL_STORE_OP,
  SESSION_LIST_TRACE_BACKFILL_STORE_OP,
  DEFINITION_WRITE_BACKFILL_STORE_OP,
]);

export const SESSIONS_PAGE_MAX_CONCURRENT_BOUNDED_OPS = 4;

export const BRANCHES_PAGE_MAX_CONCURRENT_BOUNDED_OPS = 1;

export const BOUNDED_READ_OP_LIMIT = 2;

export type DbHostOpLanes = {
  runExclusive: <T>(task: () => Promise<T>) => Promise<T>;
  runStoreOp: <T>(storeKey: string, task: () => Promise<T>) => Promise<T>;
  runInvokeOp: <T>(
    op: string,
    task: () => Promise<T>,
    options?: { background?: boolean }
  ) => Promise<T>;
};

export function createDbHostOpLanes(opts?: {
  admit?: AdmissionGate;
  onBoundedTiming?: (op: string, timing: BoundedLaneTiming) => void;
  onExclusiveSettled?: () => void;
}): DbHostOpLanes {
  const admit = opts?.admit;
  const onBoundedTiming = opts?.onBoundedTiming;
  const onExclusiveSettled = opts?.onExclusiveSettled;
  const { runExclusive: runExclusiveGate } = createHeavyOpGate({ admit });
  const runExclusive = onExclusiveSettled
    ? <T>(task: () => Promise<T>): Promise<T> =>
        runExclusiveGate(task).finally(onExclusiveSettled)
    : runExclusiveGate;
  const readLane: BoundedOpLane = createBoundedOpLane({
    limit: BOUNDED_READ_OP_LIMIT,
    admit,
  });

  return {
    runExclusive,
    runStoreOp<T>(storeKey: string, task: () => Promise<T>): Promise<T> {
      return HEAVY_STORE_OPS.has(storeKey) ? runExclusive(task) : task();
    },
    runInvokeOp<T>(
      op: string,
      task: () => Promise<T>,
      options?: { background?: boolean }
    ): Promise<T> {
      if (!BOUNDED_READ_OPS.has(op)) {
        return task();
      }
      return readLane.runBounded(
        task,
        onBoundedTiming ? (timing) => onBoundedTiming(op, timing) : undefined,
        options
      );
    },
  };
}
