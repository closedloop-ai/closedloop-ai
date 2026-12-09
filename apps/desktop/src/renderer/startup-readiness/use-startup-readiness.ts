"use client";

import { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants";
import { getTranscriptDispositionLabel } from "@repo/app/agents/lib/session-sync-status";
import type {
  OnboardingAnalysisProgress,
  OnboardingSessionDiscovery,
} from "@repo/app/onboarding/components/guided-onboarding-data";
import type { OnboardingAnalysisBanner } from "@repo/app/onboarding/components/onboarding-analysis-banner";
import {
  deriveAnalysisBannerInputs,
  isDiscoveryReady,
} from "@repo/app/onboarding/lib/onboarding-analysis-banner-inputs";
import { type ComponentProps, useEffect, useRef, useState } from "react";
import {
  type AgentMonitorRuntimeStatus,
  AgentMonitorRuntimeStatusKind,
} from "../../shared/agent-monitor-status";
import {
  deliveredSessions,
  inFlightTotalSessions,
  resolveSyncCounter,
  startupCatchUpCounter,
} from "../components/sessions/cloud-sync-pending-sessions";
import { useLocalAgentSessionUsage } from "../components/sessions/use-local-agent-session-usage";
import { useAgentMonitorStatus } from "../hooks/use-agent-monitor-status";
import { useCloudStatus } from "../hooks/use-cloud-status";
import {
  type CloudSyncProgress,
  useCloudSyncBacklog,
  useCloudSyncProgress,
} from "../hooks/use-cloud-sync-progress";
import {
  useIngestProgress,
  useMaintenanceProgress,
} from "../hooks/use-ingest-progress";
import {
  buildStartupReadinessModel,
  SavedSessionsReadinessStatus,
  type StartupReadinessModel,
  StartupReadinessPhase,
} from "./startup-readiness-state";
import { STARTUP_STORE_RECOVERY_HELP_LINK } from "./startup-store-recovery-help";

const REVEAL_DELAY_MS = 350;
const MAINTENANCE_BRIDGE_MS = 2500;
export const SYNC_DEAD_LETTER_HOLD_MS = 3000;
const SOURCE_FILES_UNIT = "source files";
const STARTUP_STATUS_PROGRESS_LABEL = "Desktop startup status";

export type StartupReadinessBannerInputs = Omit<
  ComponentProps<typeof OnboardingAnalysisBanner>,
  "onHeightChange"
>;

const IDLE: StartupReadinessBannerInputs = {
  active: false,
  analyzed: null,
  found: null,
  label: null,
  percent: null,
};

export function useStartupReadiness({
  analysis,
  syncElected,
}: {
  analysis: StartupAnalysisRead;
  syncElected: boolean;
}): StartupReadinessBannerInputs {
  const [settledBeforeElection, setSettledBeforeElection] = useState(false);
  const [deadLetterStated, setDeadLetterStated] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const lastShownRef = useRef<BarTreatment | null>(null);
  const [maintenanceObserved, setMaintenanceObserved] = useState(false);
  const [maintenanceBridgeElapsed, setMaintenanceBridgeElapsed] =
    useState(false);
  const standDown = settledBeforeElection && !syncElected;
  const active = !standDown;
  const agentMonitor = useAgentMonitorStatus(active);
  const ingest = useIngestProgress(active);
  const maintenance = useMaintenanceProgress(active);
  const cloudSync = useCloudSyncProgress(active);
  const cloudSyncBacklog = useCloudSyncBacklog(active);
  const cloudStatus = useCloudStatus(active);
  const monitorReady =
    agentMonitor?.kind === AgentMonitorRuntimeStatusKind.Ready;
  const savedSessionsQuery = useLocalAgentSessionUsage(
    {},
    { enabled: active && monitorReady }
  );

  useEffect(() => {
    if (maintenance?.active) {
      setMaintenanceObserved(true);
    }
  }, [maintenance?.active]);

  useEffect(() => {
    if (
      ingest?.complete !== true ||
      maintenance?.active === true ||
      maintenanceObserved
    ) {
      return;
    }
    const timer = globalThis.setTimeout(
      () => setMaintenanceBridgeElapsed(true),
      MAINTENANCE_BRIDGE_MS
    );
    return () => globalThis.clearTimeout(timer);
  }, [ingest?.complete, maintenance?.active, maintenanceObserved]);

  const maintenanceSettled = maintenanceObserved
    ? maintenance?.active !== true
    : maintenanceBridgeElapsed;
  const model = buildStartupReadinessModel({
    agentMonitor,
    savedSessions: {
      status: getSavedSessionsStatus({
        monitorReady,
        isError: savedSessionsQuery.isError,
        hasData: savedSessionsQuery.data !== undefined,
      }),
      total: savedSessionsQuery.data?.totalSessions ?? null,
    },
    ingest,
    maintenance,
    maintenanceSettled,
    cloudSync,
    cloudSyncBacklog,
    cloudStatus,
    syncElected,
  });
  const treatment = BAR_TREATMENT[model.phase];
  const parsingHeld =
    treatment === BarTreatment.Parsing && !isDiscoveryReady(analysis.discovery);
  const shown =
    treatment !== BarTreatment.Off &&
    !parsingHeld &&
    !(
      model.phase === StartupReadinessPhase.SyncDeadLettered && deadLetterStated
    );

  useEffect(() => {
    if (standDown) {
      return;
    }
    if (model.phase === StartupReadinessPhase.SyncingCloud) {
      setDeadLetterStated(false);
    }
    if (model.phase === StartupReadinessPhase.Ready && !syncElected) {
      setSettledBeforeElection(true);
    }
    if (!shown) {
      setRevealed(false);
      return;
    }
    if (!revealed) {
      const timer = globalThis.setTimeout(
        () => setRevealed(true),
        REVEAL_DELAY_MS
      );
      return () => globalThis.clearTimeout(timer);
    }
    if (model.phase === StartupReadinessPhase.SyncDeadLettered) {
      const timer = globalThis.setTimeout(
        () => setDeadLetterStated(true),
        SYNC_DEAD_LETTER_HOLD_MS
      );
      return () => globalThis.clearTimeout(timer);
    }
  }, [standDown, model.phase, shown, revealed, syncElected]);

  const counterSources: CounterSources = {
    analysis,
    cloudSync,
    files: model.sourceFileProgress,
  };
  if (standDown || !revealed || !shown) {
    return exitInputs(lastShownRef.current, counterSources);
  }
  lastShownRef.current = treatment;

  return {
    active: true,
    label: barLabel(treatment, model),
    ...counterInputs(treatment, counterSources),
    ...storeFailureInputs(model, agentMonitor),
  };
}

function barLabel(
  treatment: BarTreatment,
  model: StartupReadinessModel
): string | null {
  if (treatment === BarTreatment.Parsing) {
    return null;
  }
  if (model.phase === StartupReadinessPhase.SyncingCloud) {
    return getTranscriptDispositionLabel(TranscriptDisposition.Syncing);
  }
  return model.headline;
}

function getSavedSessionsStatus({
  monitorReady,
  isError,
  hasData,
}: {
  monitorReady: boolean;
  isError: boolean;
  hasData: boolean;
}): SavedSessionsReadinessStatus {
  if (isError) {
    return SavedSessionsReadinessStatus.Error;
  }
  return monitorReady && hasData
    ? SavedSessionsReadinessStatus.Ready
    : SavedSessionsReadinessStatus.Loading;
}

const BarTreatment = {
  Off: "off",
  Stage: "stage",
  Parsing: "parsing",
  Syncing: "syncing",
} as const;

type BarTreatment = (typeof BarTreatment)[keyof typeof BarTreatment];

const BAR_TREATMENT = {
  [StartupReadinessPhase.OpeningStore]: BarTreatment.Parsing,
  [StartupReadinessPhase.LoadingSaved]: BarTreatment.Parsing,
  [StartupReadinessPhase.CheckingHistory]: BarTreatment.Parsing,
  [StartupReadinessPhase.ProcessingHistory]: BarTreatment.Parsing,
  [StartupReadinessPhase.PreparingViews]: BarTreatment.Off,
  [StartupReadinessPhase.SyncingCloud]: BarTreatment.Syncing,
  [StartupReadinessPhase.SyncDeadLettered]: BarTreatment.Syncing,
  [StartupReadinessPhase.NeedsAttention]: BarTreatment.Stage,
  [StartupReadinessPhase.Ready]: BarTreatment.Off,
  [StartupReadinessPhase.Hidden]: BarTreatment.Off,
} as const satisfies Record<StartupReadinessPhase, BarTreatment>;

type CounterInputs = Pick<
  StartupReadinessBannerInputs,
  "analyzed" | "found" | "percent" | "counterUnit" | "progressLabel"
>;

function sourceFileCounterInputs(
  files: StartupReadinessModel["sourceFileProgress"]
): CounterInputs {
  return {
    analyzed: files?.processed ?? null,
    found: files?.total ?? null,
    counterUnit: SOURCE_FILES_UNIT,
    progressLabel: files
      ? "Agent history source files processed"
      : STARTUP_STATUS_PROGRESS_LABEL,
    percent: files?.percentage ?? null,
  };
}

function syncCounterInputs(progress: CloudSyncProgress | null): CounterInputs {
  const counter =
    progress?.identified === true && progress.startupCatchUp !== undefined
      ? startupCatchUpCounter(progress)
      : resolveSyncCounter({
          delivered: deliveredSessions(progress),
          total: inFlightTotalSessions(progress),
        });
  return {
    analyzed: counter?.completed ?? null,
    found: counter?.total ?? null,
    percent: counter
      ? Math.min(100, (counter.completed / counter.total) * 100)
      : null,
  };
}

export type StartupAnalysisRead = {
  discovery: OnboardingSessionDiscovery;
  progress: OnboardingAnalysisProgress;
};

type CounterSources = {
  analysis: StartupAnalysisRead;
  cloudSync: CloudSyncProgress | null;
  files: StartupReadinessModel["sourceFileProgress"];
};

function counterInputs(
  treatment: BarTreatment,
  { analysis, cloudSync, files }: CounterSources
): CounterInputs {
  if (treatment === BarTreatment.Syncing) {
    return syncCounterInputs(cloudSync);
  }
  if (treatment === BarTreatment.Parsing) {
    return parsingCounterInputs(analysis);
  }
  return sourceFileCounterInputs(files);
}

function parsingCounterInputs({
  discovery,
  progress,
}: StartupAnalysisRead): CounterInputs {
  const { analyzed, found, percent } = deriveAnalysisBannerInputs({
    discovery,
    phase: undefined,
    progress,
    settled: false,
  });
  return { analyzed, found, percent };
}

function exitInputs(
  lastShown: BarTreatment | null,
  sources: CounterSources
): StartupReadinessBannerInputs {
  if (lastShown === null) {
    return IDLE;
  }
  return { active: false, label: null, ...counterInputs(lastShown, sources) };
}

function storeFailureInputs(
  model: StartupReadinessModel,
  agentMonitor: AgentMonitorRuntimeStatus | null
): Pick<StartupReadinessBannerInputs, "detail" | "helpLink"> {
  if (
    model.phase !== StartupReadinessPhase.NeedsAttention ||
    agentMonitor?.kind !== AgentMonitorRuntimeStatusKind.Failed
  ) {
    return {};
  }
  return {
    detail: agentMonitor.reason ?? model.detail,
    ...(agentMonitor.inconsistentMigrationHistory === true
      ? { helpLink: STARTUP_STORE_RECOVERY_HELP_LINK }
      : {}),
  };
}
