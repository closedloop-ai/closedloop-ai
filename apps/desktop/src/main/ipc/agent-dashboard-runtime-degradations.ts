import type { TranscriptForceArchiveResult } from "../../shared/transcript-read-contract.js";
import type { AgentDashboardDesignSystemRuntime } from "../dashboard/agent-dashboard-design-system-runtime.js";
import {
  type OnboardingParseProgressReading,
  PARSE_PROGRESS_UNMEASURED,
} from "../onboarding/onboarding-parse-progress.js";
import type { TranscriptSyncService } from "../transcript-sync/transcript-sync-service.js";

export type AgentDashboardRuntimeProgressGetters = {
  getIngestProgress: () => ReturnType<
    AgentDashboardDesignSystemRuntime["getIngestProgress"]
  > | null;
  getFileAccessBlocks: () => ReturnType<
    AgentDashboardDesignSystemRuntime["getFileAccessBlocks"]
  >;
  getMaintenanceProgress: () => ReturnType<
    AgentDashboardDesignSystemRuntime["getMaintenanceProgress"]
  > | null;
};

export function buildAgentDashboardRuntimeProgressGetters(
  getRuntime: () => AgentDashboardDesignSystemRuntime | null
): AgentDashboardRuntimeProgressGetters {
  return {
    getIngestProgress: () => getRuntime()?.getIngestProgress() ?? null,
    getFileAccessBlocks: () => getRuntime()?.getFileAccessBlocks() ?? [],
    getMaintenanceProgress: () =>
      getRuntime()?.getMaintenanceProgress() ?? null,
  };
}

export function buildTranscriptForceSyncOversized(
  getTranscriptSync: () => TranscriptSyncService | null
): (
  externalSessionId: string,
  fileKey: string
) => Promise<TranscriptForceArchiveResult> {
  return (externalSessionId, fileKey) =>
    getTranscriptSync()?.forceSyncOversized(externalSessionId, fileKey) ??
    Promise.resolve({ kind: "unavailable" as const });
}

export function buildOnboardingParseProgressReader(
  getRuntime: () => AgentDashboardDesignSystemRuntime | null
): (harnesses: readonly string[]) => OnboardingParseProgressReading {
  return (harnesses) =>
    getRuntime()?.readParseProgress(harnesses) ?? PARSE_PROGRESS_UNMEASURED;
}
