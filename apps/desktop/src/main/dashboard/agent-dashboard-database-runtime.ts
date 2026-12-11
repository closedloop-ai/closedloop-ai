import type { AgentSessionSyncSource } from "../agent-sync/agent-session-sync-source.js";
import type { TranscriptSyncStore } from "../database/transcript-sync-store.js";

export type AgentDashboardDatabaseRuntime = {
  connection: null;
  syncSource: AgentSessionSyncSource | null;
  isInitialSessionProjectionReady(): boolean;
  transcriptSync: TranscriptSyncStore | null;
  invokeStoreOp: (name: string, args?: unknown[]) => Promise<unknown>;
};
