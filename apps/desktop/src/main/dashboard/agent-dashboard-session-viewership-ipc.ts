import { ipcMain } from "electron";
import type { ThreadViewedResult } from "../../shared/thread-viewership-contract.js";
import { THREAD_VIEWED_CHANNEL } from "../../shared/thread-viewership-contract.js";
import { DB_HOST_STORE_OP_PREFIX } from "../database/db-host/db-host-store-op-registry.js";
import { coerceDbId } from "../database/ipc-validation.js";
import { SESSION_VIEWERSHIP_RECORD_STORE_OP } from "../database/session-viewership-store.js";
import { isThreadViewershipSignalEnabled } from "../session/thread-viewership-gate.js";
import type { WithDb } from "./agent-dashboard-ipc-handler-wrappers.js";
import type { InvokeStoreOp } from "./agent-dashboard-runtime-options.js";

export function registerSessionViewershipIpcHandlers(deps: {
  withDb: WithDb;
  invokeStoreOp: InvokeStoreOp;
  now?: () => Date;
  isEnabled?: () => boolean;
}): void {
  const now = deps.now ?? (() => new Date());
  const isEnabled = deps.isEnabled ?? isThreadViewershipSignalEnabled;
  ipcMain.handle(
    THREAD_VIEWED_CHANNEL,
    deps.withDb(
      async (_db, rawSessionId: unknown): Promise<ThreadViewedResult> => {
        const sessionId = coerceDbId(rawSessionId);
        if (sessionId === null || !isEnabled()) {
          return { recorded: false };
        }
        const recorded = await deps.invokeStoreOp(
          `${DB_HOST_STORE_OP_PREFIX}${SESSION_VIEWERSHIP_RECORD_STORE_OP}`,
          [sessionId, now().toISOString()]
        );
        return { recorded: recorded === true };
      }
    )
  );
}
