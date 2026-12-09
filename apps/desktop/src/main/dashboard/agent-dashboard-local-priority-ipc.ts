import type { BrowserWindow } from "electron";
import { ipcMain } from "electron";
import { DesktopRendererEventChannel } from "../../shared/desktop-renderer-event-channel.js";
import {
  LOCAL_BRANCH_PRIORITY_WRITE_CHANNEL,
  LOCAL_SESSION_PRIORITY_WRITE_CHANNEL,
  type LocalPriorityWriteResult,
  LocalPriorityWriteStatus,
} from "../../shared/local-priority-write-contract.js";
import {
  LOCAL_BRANCH_PRIORITY_WRITE_STORE_OP,
  LOCAL_SESSION_PRIORITY_WRITE_STORE_OP,
  localBranchPriorityWriteRequestSchema,
  localPriorityWriteResultSchema,
  localSessionPriorityWriteRequestSchema,
} from "../database/local-priority-store.js";
import { sendToRendererWindow } from "../ipc/renderer-ipc.js";
import type { WithDb } from "./agent-dashboard-ipc-handler-wrappers.js";
import type { InvokeStoreOp } from "./agent-dashboard-runtime-options.js";

const DB_CHANGED_CHANNEL = DesktopRendererEventChannel.DbChanged;

type LocalPriorityIpcDeps = {
  withDb: WithDb;
  invokeStoreOp: InvokeStoreOp;
  getWindow: () => BrowserWindow | null;
  now?: () => Date;
};

export function registerLocalPriorityIpcHandlers(
  deps: LocalPriorityIpcDeps
): void {
  registerPriorityWriteChannel(deps, {
    channel: LOCAL_SESSION_PRIORITY_WRITE_CHANNEL,
    requestSchema: localSessionPriorityWriteRequestSchema,
    storeOp: LOCAL_SESSION_PRIORITY_WRITE_STORE_OP,
    changedPayload: (id) => ({ sessionId: id }),
  });
  registerPriorityWriteChannel(deps, {
    channel: LOCAL_BRANCH_PRIORITY_WRITE_CHANNEL,
    requestSchema: localBranchPriorityWriteRequestSchema,
    storeOp: LOCAL_BRANCH_PRIORITY_WRITE_STORE_OP,
    changedPayload: () => ({}),
  });
}

function registerPriorityWriteChannel(
  deps: LocalPriorityIpcDeps,
  lane: {
    channel: string;
    requestSchema: typeof localSessionPriorityWriteRequestSchema;
    storeOp: string;
    changedPayload: (id: string) => { sessionId?: string };
  }
): void {
  const now = deps.now ?? (() => new Date());
  ipcMain.handle(
    lane.channel,
    deps.withDb(
      async (_db, raw: unknown): Promise<LocalPriorityWriteResult> => {
        const request = lane.requestSchema.safeParse(raw);
        if (!request.success) {
          throw new Error("Invalid priority write IPC payload.");
        }
        const result = localPriorityWriteResultSchema.parse(
          await deps.invokeStoreOp(lane.storeOp, [
            request.data,
            now().toISOString(),
          ])
        );
        if (result.status === LocalPriorityWriteStatus.Written) {
          sendToRendererWindow(
            deps.getWindow(),
            DB_CHANGED_CHANNEL,
            lane.changedPayload(request.data.id)
          );
        }
        return result;
      }
    )
  );
}
