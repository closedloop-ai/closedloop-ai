import { TelemetryHarnessName } from "@closedloop-ai/telemetry-contract/resource";
import type { TranscriptEgressGate } from "../../shared/transcript-sync-status-contract.js";
import type { AgentDashboardDesignSystemRuntime } from "../dashboard/agent-dashboard-design-system-runtime.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import { createDesktopTranscriptsClient } from "../transcript/desktop-transcripts-client.js";
import type { SignedInUserIdentity } from "../util/user-identity.js";
import type { UtilityProcessForkFn } from "../utility-process/node-utility-process-fork.js";
import {
  createTranscriptSyncExecutor,
  statTranscriptFile,
} from "./transcript-sync-executor.js";
import { TranscriptSyncService } from "./transcript-sync-service.js";
import type { TranscriptAccountHold } from "./transcript-sync-types.js";
import {
  TRANSCRIPT_SOURCE_GONE_DEAD_LETTER_PREFIX,
  TranscriptSourceHarness,
} from "./transcript-sync-types.js";
import {
  isPendingTrustedTranscriptPath,
  resolveTrustedClaudeTranscriptPath,
} from "./trusted-transcript-path.js";
import { createUtilityProcessOpencodeMaterializeRunner } from "./utility-process-opencode-materialize-runner.js";

export type DesktopTranscriptSyncDeps = {
  getAccessToken: () => Promise<string | null>;
  getApiOrigin: () => string;
  invalidateAccessToken?: (rejectedToken: string) => void;
  stateDir: string;
  getAgentDashboardRuntime: () => AgentDashboardDesignSystemRuntime | null;
  getComputeTargetId: () => string | null;
  isTranscriptSyncEnabled: () => boolean;
  isTranscriptSyncTierAllowed: () => boolean;
  getTranscriptSyncTierGate: () => TranscriptEgressGate;
  hasDesktopSessionAuth: () => boolean;
  getSyncIdentity?: () => SignedInUserIdentity | null;
  getAccountHold?: () => TranscriptAccountHold | null;
  forkWorker?: UtilityProcessForkFn;
};

export function createDesktopTranscriptSyncService(
  deps: DesktopTranscriptSyncDeps
): TranscriptSyncService {
  const transcriptsClient = createDesktopTranscriptsClient({
    getAccessToken: () => deps.getAccessToken(),
    getApiOrigin: () => deps.getApiOrigin(),
    onUnauthorized: deps.invalidateAccessToken,
  });
  const stateDir = deps.stateDir;
  const opencodeMaterializeRunner =
    createUtilityProcessOpencodeMaterializeRunner({
      stateDir,
      log: (message) => gatewayLog.info("transcript-sync", message),
      ...(deps.forkWorker ? { forkWorker: deps.forkWorker } : {}),
    });
  return new TranscriptSyncService({
    getStore: () => deps.getAgentDashboardRuntime()?.transcriptSync ?? null,
    buildExecutor: (store) =>
      createTranscriptSyncExecutor({
        store,
        client: transcriptsClient,
        getComputeTargetId: () => deps.getComputeTargetId(),
        isSyncStillPermitted: () =>
          deps.isTranscriptSyncEnabled() && deps.isTranscriptSyncTierAllowed(),
        now: () => new Date().toISOString(),
        log: (message) => gatewayLog.info("transcript-sync", message),
      }),
    discover: async () => {
      const [discoveryModule, materializedModule] = await Promise.all([
        import("./transcript-discovery.js"),
        import("./opencode-materialized-discovery.js"),
      ]);
      return discoveryModule.discoverTranscriptFiles({
        listOpencodeMaterializedFiles: () =>
          materializedModule.listOpencodeMaterializedFiles(stateDir),
      });
    },
    resolveLiveRef: async (harness, mappedSourcePath, changedPath) => {
      const module = await import("./live-transcript-ref-resolver.js");
      return module.resolveLiveTranscriptFileKey(
        harness,
        mappedSourcePath,
        changedPath
      );
    },
    listSubagentRefs: async (mainTranscriptPath) => {
      const module = await import("./live-transcript-ref-resolver.js");
      return module.listClaudeSubagentRefsForTranscript(mainTranscriptPath);
    },
    materialize: () => opencodeMaterializeRunner.materialize(),
    stopMaterialize: () => opencodeMaterializeRunner.stop(),
    noteMaterializeOutcome: (kind) =>
      deps
        .getAgentDashboardRuntime()
        ?.noteMaterializeOutcome?.(TelemetryHarnessName.OpenCode, kind),
    redriveOnStart: () => {
      const store = deps.getAgentDashboardRuntime()?.transcriptSync ?? null;
      if (!store) {
        return Promise.resolve(0);
      }
      return store.redriveDeadLettered({
        sourceHarness: TranscriptSourceHarness.OpenCode,
        lastErrorPrefix: TRANSCRIPT_SOURCE_GONE_DEAD_LETTER_PREFIX,
        now: new Date().toISOString(),
      });
    },
    isEnabled: () => deps.isTranscriptSyncEnabled(),
    getCloudSyncTierGate: () => deps.getTranscriptSyncTierGate(),
    isOnline: () =>
      deps.getComputeTargetId() !== null && deps.hasDesktopSessionAuth(),
    getComputeTargetId: () => deps.getComputeTargetId(),
    getSyncIdentity: () => deps.getSyncIdentity?.() ?? null,
    getAccountHold: () => deps.getAccountHold?.() ?? null,
    resolveTrustedTranscriptPath: (candidate) =>
      resolveTrustedClaudeTranscriptPath(candidate),
    isPendingTrustedTranscriptPath: (candidate) =>
      isPendingTrustedTranscriptPath(candidate),
    statFile: statTranscriptFile,
    log: (message) => gatewayLog.info("transcript-sync", message),
    emitSyncBatch: (event) =>
      deps.getAgentDashboardRuntime()?.emitSyncBatch?.(event),
  });
}
