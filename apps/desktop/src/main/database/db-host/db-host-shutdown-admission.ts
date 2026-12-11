import { INGEST_BATCH_RESUME_CURSOR_WRITE_OP } from "../ingest-batch-resume-cursor-store.js";
import type { DbHostAgentDatabase } from "../sqlite-contract.js";
import { DB_HOST_STORE_OP_PREFIX } from "./db-host-store-op-registry.js";

const COLLECTOR_INGEST_STORE_SAVE_OP =
  "collectorIngestStores.save" satisfies `collectorIngestStores.${keyof DbHostAgentDatabase["collectorIngestStores"] & string}`;

const SHUTDOWN_ADMITTED_OPS: ReadonlySet<string> = new Set([
  `${DB_HOST_STORE_OP_PREFIX}${INGEST_BATCH_RESUME_CURSOR_WRITE_OP}`,
  COLLECTOR_INGEST_STORE_SAVE_OP,
]);

export function isAdmittedDuringShutdown(op: string): boolean {
  return SHUTDOWN_ADMITTED_OPS.has(op);
}
