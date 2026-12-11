import { log } from "@repo/observability/log";
import { loadDocSyncEnvOrExit } from "./env";
import { installProcessFaultHandlers } from "./lifecycle/process-faults";
import { createDocSyncServer, HTTP_SERVER_ERROR_EVENT } from "./server";
import { claimOwnerSlot, ownerSlotsFor } from "./spike/owner-routing";
import { pgDocumentStorage } from "./storage/document-storage";
import { MIGRATIONS_DIR, runMigrationsOrExit } from "./storage/migrate";
import { createPool, createProbePool } from "./storage/pool";
import {
  loadRevocationsOrExit,
  pgRevocationLog,
} from "./storage/revocation-log";

const env = await loadDocSyncEnvOrExit(process.env);
const pool = env ? createPool(env.pg) : undefined;
const migrated = pool ? await runMigrationsOrExit(pool, MIGRATIONS_DIR) : false;
const revocationLog = pool && migrated ? pgRevocationLog(pool) : undefined;
const bootRevocations = revocationLog
  ? await loadRevocationsOrExit(revocationLog)
  : undefined;

const ownerSlots =
  env && pool ? ownerSlotsFor(env.spike, pool, env.port) : undefined;

if (env && pool && revocationLog && bootRevocations) {
  const { server, shutdown } = createDocSyncServer(
    env,
    pgDocumentStorage(pool, createProbePool(env.pg)),
    { bootRevocations, revocationLog, ownerSlots }
  );
  const exitAfterShutdown = (code: number): void => {
    shutdown().finally(() => process.exit(code));
  };
  installProcessFaultHandlers({ onFatal: () => exitAfterShutdown(1) });
  const onServerError = (error: unknown): void => {
    log.error("Doc sync HTTP server error", {
      event: HTTP_SERVER_ERROR_EVENT,
      error,
    });
    exitAfterShutdown(1);
  };

  server.httpServer.on("error", onServerError);
  server.listen().then(() => {
    log.info("Doc sync service listening", {
      event: "doc_sync.listening",
      port: server.address.port,
    });
    if (ownerSlots) {
      claimOwnerSlot(ownerSlots);
    }
  }, onServerError);

  process.on("SIGTERM", () => exitAfterShutdown(0));
  process.on("SIGINT", () => exitAfterShutdown(0));
}
