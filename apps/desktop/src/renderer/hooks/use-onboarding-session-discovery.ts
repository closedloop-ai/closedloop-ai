import type { AgentSessionQueryFilters } from "@repo/app/agents/data-source/agent-sessions-data-source";
import {
  type OnboardingAnalysisEstimate,
  OnboardingAnalysisEstimateStatus,
  type OnboardingAnalysisProgress,
  type OnboardingSessionDiscovery,
} from "@repo/app/onboarding/components/guided-onboarding-data";
import { harnessDisplayLabel } from "@repo/app/onboarding/lib/harness-display-label";
import {
  foldOnboardingSessionDiscovery,
  OnboardingEnumerationQuality,
  type OnboardingHarnessSessions,
  type OnboardingParseBytes,
} from "@repo/app/onboarding/lib/onboarding-session-discovery";
import { useEffect, useMemo, useRef } from "react";
import { LOCAL_SESSION_SOURCE_STATUSES } from "../../shared/local-session-source-status";
import {
  type AnalysisEtaWireShape,
  OnboardingHarnessOutcome,
  OnboardingInventoryCompleteness,
  OnboardingInventoryStatus,
  type OnboardingInventoryWire,
} from "../../shared/onboarding-local-state-contract";
import { UNKNOWN_HARNESS_BUCKET } from "../../shared/shared-agent-sessions-contract";
import { AnalysisEtaKind } from "../../shared/transcript-analysis-eta-contract";
import { useLocalSessionSourceStatus } from "../components/sessions/sessions-view-source-status";
import { useLocalAgentSessionUsage } from "../components/sessions/use-local-agent-session-usage";
import { BOOT_IMPORT_STORE_POLL_MS } from "./boot-import-store-poll";
import { isBootImportSettled } from "./ingest-progress-terminal";
import { useIngestProgress } from "./use-ingest-progress";
import { useOnboardingLocalState } from "./use-onboarding-local-state";

const ALL_LOCAL_SESSIONS: AgentSessionQueryFilters = {};

const MS_PER_MINUTE = 60_000;

const ETA_KIND_TO_ESTIMATE: Record<
  AnalysisEtaKind,
  OnboardingAnalysisEstimateStatus
> = {
  [AnalysisEtaKind.Measured]: OnboardingAnalysisEstimateStatus.Measured,
  [AnalysisEtaKind.Calculating]: OnboardingAnalysisEstimateStatus.Calculating,
  [AnalysisEtaKind.Unavailable]: OnboardingAnalysisEstimateStatus.Unavailable,
  [AnalysisEtaKind.Complete]: OnboardingAnalysisEstimateStatus.Complete,
};

const ETA_KIND_LOOKUP = new Map<string, OnboardingAnalysisEstimateStatus>(
  Object.entries(ETA_KIND_TO_ESTIMATE)
);

const COMPLETENESS_TO_QUALITY: Record<
  OnboardingInventoryCompleteness,
  OnboardingEnumerationQuality
> = {
  [OnboardingInventoryCompleteness.Complete]:
    OnboardingEnumerationQuality.Whole,
  [OnboardingInventoryCompleteness.Partial]: OnboardingEnumerationQuality.Whole,
  [OnboardingInventoryCompleteness.Unavailable]:
    OnboardingEnumerationQuality.Withdrawn,
};

type MeasuredInventoryWire = Extract<
  OnboardingInventoryWire,
  { status: typeof OnboardingInventoryStatus.Measured }
>;

export type OnboardingSessionDiscoveryRead = {
  discovery: OnboardingSessionDiscovery;
  progress: OnboardingAnalysisProgress;
  settled: boolean;
  started: boolean;
};

export function useOnboardingSessionDiscovery(
  active: boolean,
  attemptId?: string
): OnboardingSessionDiscoveryRead {
  const localState = useOnboardingLocalState(active, attemptId);
  const ingest = useIngestProgress(active);
  const { status: localSourceStatus } = useLocalSessionSourceStatus();
  const localSourceReady =
    localSourceStatus === LOCAL_SESSION_SOURCE_STATUSES.ready;
  const settled = isBootImportSettled(ingest);
  const usage = useLocalAgentSessionUsage(ALL_LOCAL_SESSIONS, {
    enabled: active && localSourceReady,
    refetchInterval: settled ? false : BOOT_IMPORT_STORE_POLL_MS,
  });
  const refetchUsage = usage.refetch;
  const settledReadTaken = useRef(false);
  useEffect(() => {
    if (!(settled && active && localSourceReady)) {
      settledReadTaken.current = false;
      return;
    }
    if (settledReadTaken.current) {
      return;
    }
    settledReadTaken.current = true;
    refetchUsage().catch(() => undefined);
  }, [active, localSourceReady, refetchUsage, settled]);

  const snapshot = localState.state === "ready" ? localState.snapshot : null;
  const inventory = snapshot?.inventory ?? null;
  const analysisEta = snapshot?.analysisEta ?? null;
  const usageByHarness = usage.data?.byHarness;
  const usageSettled = localSourceReady && !usage.isLoading;

  return useMemo(() => {
    const measured =
      inventory?.status === OnboardingInventoryStatus.Measured
        ? inventory
        : null;
    return {
      ...foldOnboardingSessionDiscovery({
        absent: absentHarnesses(measured),
        analyzed: analyzedSessions(usageByHarness, usageSettled),
        bytes: parseBytes(measured, analysisEta),
        estimate: toEstimate(analysisEta),
        found: discoveredSessions(measured),
        label: harnessDisplayLabel,
        logBytes: measured?.physicalBytes ?? null,
        quality: enumerationQuality(measured),
      }),
      settled: isBootImportSettled(ingest),
      started:
        isBootImportSettled(ingest) || (ingest?.byHarness.length ?? 0) > 0,
    };
  }, [analysisEta, ingest, inventory, usageByHarness, usageSettled]);
}

function toEstimate(
  eta: AnalysisEtaWireShape | null
): OnboardingAnalysisEstimate {
  if (eta === null) {
    return { status: OnboardingAnalysisEstimateStatus.Unknown };
  }
  const status = ETA_KIND_LOOKUP.get(eta.kind);
  if (status === undefined) {
    return { status: OnboardingAnalysisEstimateStatus.Unknown };
  }
  if (status !== OnboardingAnalysisEstimateStatus.Measured) {
    return { status };
  }
  if (eta.remainingMs === undefined) {
    return { status: OnboardingAnalysisEstimateStatus.Unavailable };
  }
  return {
    remainingMinutes: eta.remainingMs / MS_PER_MINUTE,
    status: OnboardingAnalysisEstimateStatus.Measured,
  };
}

function discoveredSessions(
  measured: MeasuredInventoryWire | null
): readonly OnboardingHarnessSessions[] | null {
  const found = (measured?.sessionsByHarness ?? []).map(
    (entry): OnboardingHarnessSessions => ({
      harness: entry.harness,
      sessions: entry.sessionCount,
    })
  );
  return found.length > 0 ? found : null;
}

function analyzedSessions(
  byHarness: readonly { harness: string; sessionCount: number }[] | undefined,
  settled: boolean
): readonly OnboardingHarnessSessions[] | null {
  if (!settled || byHarness === undefined) {
    return null;
  }
  return byHarness
    .filter(
      (row) => row.harness !== UNKNOWN_HARNESS_BUCKET && row.sessionCount > 0
    )
    .map((row) => ({ harness: row.harness, sessions: row.sessionCount }));
}

function absentHarnesses(
  measured: MeasuredInventoryWire | null
): readonly string[] {
  return (measured?.evidence ?? [])
    .filter((entry) => entry.outcome === OnboardingHarnessOutcome.Absent)
    .map((entry) => entry.harness);
}

function enumerationQuality(
  measured: MeasuredInventoryWire | null
): OnboardingEnumerationQuality {
  if (measured === null) {
    return OnboardingEnumerationQuality.Withdrawn;
  }
  return COMPLETENESS_TO_QUALITY[measured.parseCompleteness];
}

function parseBytes(
  measured: MeasuredInventoryWire | null,
  eta: AnalysisEtaWireShape | null
): OnboardingParseBytes | null {
  if (measured === null) {
    return null;
  }
  const parsed = measured.parsedBytes;
  if (parsed !== undefined && parsed <= measured.eligibleParseBytes) {
    return {
      eligible: measured.eligibleParseBytes,
      remaining: measured.eligibleParseBytes - parsed,
    };
  }
  if (eta === null) {
    return null;
  }
  if (eta.kind !== AnalysisEtaKind.Measured) {
    return null;
  }
  if (eta.remainingBytes === undefined) {
    return null;
  }
  if (measured.inventoryRevision !== eta.inventoryRevision) {
    return null;
  }
  return {
    eligible: measured.eligibleParseBytes,
    remaining: eta.remainingBytes,
  };
}
