import { ATTRIBUTION_EVIDENCE_RESEND_STORE_OP } from "../attribution-evidence-resend-contract.js";
import { HEAVY_STORE_OPS } from "./db-host-op-lanes.js";
import { DB_HOST_STORE_OP_PREFIX } from "./db-host-store-op-registry.js";

export const STORE_OPEN_DEADLINE_MS = 10 * 60 * 1000;

export const STORE_INVOKE_DEADLINE_MS = 5 * 60 * 1000;

export const STORE_HEAVY_DEADLINE_MS = 60 * 60 * 1000;

export const STORE_UNRESPONSIVE_DEADLINE_MS =
  STORE_HEAVY_DEADLINE_MS + STORE_INVOKE_DEADLINE_MS;

export const STORE_CLOSE_DEADLINE_MS = 1500;

const HEAVY_OP_REASONS: ReadonlyMap<string, string> = new Map([
  [
    "importer.importSession",
    "one session's whole import; unbounded in tool-use count",
  ],
  [
    `${DB_HOST_STORE_OP_PREFIX}packScanner.run`,
    "the whole filesystem walk plus its writes, on the store thread",
  ],
  [
    `${DB_HOST_STORE_OP_PREFIX}packScanner.collectDefinitions`,
    "the complete-or-fall-back on-host walk: slow, but it converges",
  ],
  [
    `${DB_HOST_STORE_OP_PREFIX}plans.backfill`,
    "extracts and upserts every plan in the plans dir, in bounded chunks",
  ],
  [
    `${DB_HOST_STORE_OP_PREFIX}${ATTRIBUTION_EVIDENCE_RESEND_STORE_OP}`,
    "queues every attribution-revision session with evidence, in bounded chunks",
  ],
]);

export function storeExecuteDeadlineMs(op: string): number {
  if (HEAVY_OP_REASONS.has(op)) {
    return STORE_HEAVY_DEADLINE_MS;
  }
  if (op.startsWith(DB_HOST_STORE_OP_PREFIX)) {
    const storeKey = op.slice(DB_HOST_STORE_OP_PREFIX.length);
    return HEAVY_STORE_OPS.has(storeKey)
      ? STORE_HEAVY_DEADLINE_MS
      : STORE_INVOKE_DEADLINE_MS;
  }
  return STORE_INVOKE_DEADLINE_MS;
}

export function heavyDeadlineOps(): readonly string[] {
  return [...HEAVY_OP_REASONS.keys()];
}
