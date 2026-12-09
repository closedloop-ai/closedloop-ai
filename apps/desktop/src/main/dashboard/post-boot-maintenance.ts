import { ImportIngestFailure } from "@closedloop-ai/telemetry-contract/app";
import { dropOnDbHostLifecycleError } from "../../shared/db-host-fire-and-forget.js";
import { DesktopRendererEventChannel } from "../../shared/desktop-renderer-event-channel.js";
import { MaintenancePhase } from "../../shared/maintenance-progress-contract.js";
import { reportIngestFailure } from "../collectors/engine/collector-ingest-failure.js";
import { applyParseSideReport } from "../collectors/engine/collector-manager-pass-resources.js";
import { runDataRevisionRebuild } from "../collectors/engine/data-revision-rebuild.js";
import type { DataRevisionRebuildSummary } from "../collectors/engine/data-revision-rebuild-summary.js";
import { mergeDataRevisionRebuildSummaries } from "../collectors/engine/data-revision-rebuild-summary-merge.js";
import type { HistoricalParseRunner } from "../collectors/engine/historical-parse-runner.js";
import { isHistoricalParseWorkerParserOutputError } from "../collectors/engine/historical-parse-worker-protocol.js";
import { runActivitySegmentBackfillRuntimeBoundary } from "../collectors/parsing/activity-segment-backfill-runtime-boundary.js";
import { runArtifactLinkBackfillRuntimeBoundary } from "../collectors/parsing/artifact-link-backfill-runtime-boundary.js";
import {
  CollectorParseScope,
  type HarnessCollector,
  type NormalizedSession,
} from "../collectors/types.js";
import {
  DB_HOST_EXIT_MAX_ATTEMPTS,
  redriveOnDbHostExit,
} from "../database/db-host/db-host-exit-redrive.js";
import { DEFINITION_WRITE_BACKFILL_STORE_OP } from "../database/definition-write-backfill-contract.js";
import { SESSION_LIST_TRACE_BACKFILL_STORE_OP } from "../database/session-list-trace-maintenance-contract.js";
import { runSkillShadowInventoryRepairBoundary } from "../database/skill-shadow-inventory-repair-boundary.js";
import type { DbHostAgentDatabase } from "../database/sqlite.js";
import { sendToRendererWindow } from "../ipc/renderer-ipc.js";
import {
  attributionOwnersDerived,
  beginAttributionOwnersRebuild,
  parsePolicyFlipCount,
} from "../parse-policy/attribution-owners-derived.js";
import { effectiveParsePolicy } from "../parse-policy/effective-parse-policy.js";
import type { ParsePolicy } from "../parse-policy/parse-policy.js";
import { runDataRevisionSyncEnqueueAndFeed } from "./data-revision-sync-enqueue.js";
import type { OwedLiveCaptureRecheck } from "./owed-live-capture-recheck.js";

export type PostBootMaintenanceDeps = {
  onIngestFailure?: (reason: ImportIngestFailure) => void;
  isMaintenanceActive: (generation: number) => boolean;
  setMaintenancePhase: (generation: number, phase: MaintenancePhase) => void;
  setMaintenancePhaseProgress?: (
    generation: number,
    phase: typeof MaintenancePhase.Rebuild,
    progress: { processed: number; total: number }
  ) => void;
  agentDatabase: DbHostAgentDatabase;
  getCollectors: () => readonly HarnessCollector[];
  getHistoricalParseRunner: () => HistoricalParseRunner | null;
  invokeStoreOp: (name: string, args?: unknown[]) => Promise<unknown>;
  getWindow: () => Electron.BrowserWindow | null;
  log: (message: string) => void;
  hasRecentRendererRead?: () => boolean;
  isDbHostUnderMemoryPressure: () => boolean;
  injectSyncBackfillIds?: (
    ids: readonly string[],
    capturedSourceKey: string | null
  ) => void;
  cooperativeDelay: (ms: number) => Promise<void>;
  resolveComputeTargetId: () => string | null;
  retryFailedRebuild?: () => void;
  /**
   * ISS-14772: told what each settled rebuild left parked as a live capture,
   * and told when a failed one is not re-armed, so neither strands those rows
   * until the next restart.
   */
  owedLiveCaptureRecheck?: Pick<
    OwedLiveCaptureRecheck,
    "afterRebuild" | "afterFailedRebuild"
  >;
  reportRebuildOutcome?: (
    summary: DataRevisionRebuildSummary,
    failure: { error: unknown } | null
  ) => void;
};

export type PostBootMaintenance = {
  runPostBootMaintenance: (generation: number) => Promise<void>;
};

export function createPostBootMaintenance(
  deps: PostBootMaintenanceDeps
): PostBootMaintenance {
  let failedRebuilds = 0;
  let failedRebuildsSinceFlip = parsePolicyFlipCount();

  const runPostBootMaintenance = async (generation: number): Promise<void> => {
    const shouldContinue = () => deps.isMaintenanceActive(generation);
    deps.setMaintenancePhase(generation, MaintenancePhase.Rebuild);
    await runSkillShadowInventoryMaintenance(shouldContinue);
    if (!shouldContinue()) {
      return;
    }
    const rebuildCancelled = await runDataRevisionMaintenance(
      shouldContinue,
      generation
    );
    if (rebuildCancelled || !shouldContinue()) {
      return;
    }
    deps.setMaintenancePhase(generation, MaintenancePhase.ArtifactLinks);
    await runArtifactLinkBackfillMaintenance(shouldContinue);
    if (!shouldContinue()) {
      return;
    }
    await runMaintenancePass(shouldContinue, "session-list trace repair", () =>
      deps.invokeStoreOp(SESSION_LIST_TRACE_BACKFILL_STORE_OP)
    );
    if (!shouldContinue()) {
      return;
    }
    await runActivitySegmentBackfillMaintenance(shouldContinue);
    if (!shouldContinue()) {
      return;
    }
    await runMaintenancePass(shouldContinue, "definition-write backfill", () =>
      deps.invokeStoreOp(DEFINITION_WRITE_BACKFILL_STORE_OP)
    );
  };

  const runSkillShadowInventoryMaintenance = async (
    shouldContinue: () => boolean
  ): Promise<void> => {
    const repair = await runSkillShadowInventoryRepairBoundary({
      invokeStoreOp: deps.invokeStoreOp,
      log: deps.log,
    });
    if (!shouldContinue()) {
      return;
    }
    if (repair.deletedComponents > 0) {
      sendToRendererWindow(
        deps.getWindow(),
        DesktopRendererEventChannel.DbChanged,
        {}
      );
    }
  };

  const runDataRevisionMaintenance = async (
    shouldContinue: () => boolean,
    generation: number
  ): Promise<boolean> => {
    const attemptSummaries: DataRevisionRebuildSummary[] = [];
    const ownersRebuilt = beginAttributionOwnersRebuild();
    const failure = await captureDataRevisionRebuildFailure(
      shouldContinue,
      attemptSummaries,
      generation
    );
    if (!shouldContinue()) {
      return true;
    }
    const abandonedAttempt = attemptSummaries.length > 1 || failure !== null;
    const summary = mergeDataRevisionRebuildSummaries(attemptSummaries);
    deps.reportRebuildOutcome?.(summary, failure);
    const cancelled = await applyDataRevisionRebuildResults(
      summary,
      abandonedAttempt,
      shouldContinue
    );
    if (failure) {
      const reason =
        failure.error instanceof Error
          ? failure.error.message
          : String(failure.error);
      deps.log(`data-revision rebuild failed: ${reason}`);
      const evidenceCanTurnOn =
        effectiveParsePolicy().attributionEvidence &&
        !attributionOwnersDerived();
      const reArmed =
        evidenceCanTurnOn && !cancelled && reArmUnderivedOwners(reason);
      if (!(reArmed || cancelled)) {
        deps.owedLiveCaptureRecheck?.afterFailedRebuild();
      }
    } else if (!cancelled) {
      deps.owedLiveCaptureRecheck?.afterRebuild(summary);
      failedRebuilds = 0;
      ownersRebuilt();
    }
    return cancelled;
  };

  /**
   * ISS-14472: until a rebuild completes, sync withholds operation evidence,
   * and short of a flip, a collector restart or the next boot nothing else
   * reruns it. At most {@link DB_HOST_EXIT_MAX_ATTEMPTS} rebuilds in a row:
   * the bound its own re-drive already puts on this unit of work, which
   * resumes from the DATA_REVISION stamp rather than re-walking. Answers
   * whether it re-armed; past the bound the owed live-capture recheck
   * (ISS-14772) takes over at its own bounded cadence.
   */
  const reArmUnderivedOwners = (reason: string): boolean => {
    if (failedRebuildsSinceFlip !== parsePolicyFlipCount()) {
      failedRebuildsSinceFlip = parsePolicyFlipCount();
      failedRebuilds = 0;
    }
    failedRebuilds += 1;
    const retry = failedRebuilds < DB_HOST_EXIT_MAX_ATTEMPTS;
    deps.log(
      `attribution owners gate: closed (data-revision rebuild failed ${failedRebuilds}/${DB_HOST_EXIT_MAX_ATTEMPTS}: ${reason}; ${retry ? "re-arming" : "not re-armed again"})`
    );
    if (retry) {
      deps.retryFailedRebuild?.();
    }
    return retry && deps.retryFailedRebuild !== undefined;
  };

  const captureDataRevisionRebuildFailure = async (
    shouldContinue: () => boolean,
    attemptSummaries: DataRevisionRebuildSummary[],
    generation: number
  ): Promise<{ error: unknown } | null> => {
    try {
      await redriveOnDbHostExit(
        () => {
          deps.setMaintenancePhase(generation, MaintenancePhase.Rebuild);
          return runDataRevisionRebuild({
            collectors: deps.getCollectors(),
            db: deps.agentDatabase,
            log: deps.log,
            shouldContinue,
            cooperativeDelay: deps.cooperativeDelay,
            hasRecentRendererRead: deps.hasRecentRendererRead,
            isDbHostUnderMemoryPressure: () =>
              deps.isDbHostUnderMemoryPressure(),
            useStoredComponentInvocationRebuild: true,
            reportSummary: (attempt) => {
              attemptSummaries.push(attempt);
            },
            reportProgress: (progress) => {
              deps.setMaintenancePhaseProgress?.(
                generation,
                MaintenancePhase.Rebuild,
                progress
              );
            },
            parseSource: rebuildParseSource(
              deps.getHistoricalParseRunner,
              (reason) => {
                if (shouldContinue()) {
                  reportIngestFailure(deps.onIngestFailure, reason);
                }
              }
            ),
          });
        },
        { label: "data-revision rebuild", log: deps.log }
      );
    } catch (e: unknown) {
      return { error: e };
    }
    return null;
  };

  const applyDataRevisionRebuildResults = async (
    summary: DataRevisionRebuildSummary,
    abandonedAttempt: boolean,
    shouldContinue: () => boolean
  ): Promise<boolean> => {
    try {
      const capturedComputeTargetId = deps.resolveComputeTargetId();
      await runDataRevisionSyncEnqueueAndFeed({
        changedSessionIds: summary.changedSessionIds,
        capturedComputeTargetId,
        enqueueOutboxEntries:
          deps.agentDatabase.syncSource?.enqueueOutboxEntries,
        resolveLiveComputeTargetId: () => deps.resolveComputeTargetId(),
        injectSyncBackfillIds: deps.injectSyncBackfillIds,
        shouldContinue,
        log: deps.log,
      });
      if (!shouldContinue()) {
        return true;
      }
      if (
        summary.rebuilt > 0 ||
        summary.deleted > 0 ||
        summary.missingSourceRollupsRecomputed > 0 ||
        abandonedAttempt
      ) {
        const invalidated: unknown =
          deps.agentDatabase.sessions.invalidateHistoricalDetails();
        if (invalidated instanceof Promise) {
          dropOnDbHostLifecycleError(invalidated, {
            label: "session historical-details invalidation",
            log: deps.log,
          });
        }
        sendToRendererWindow(
          deps.getWindow(),
          DesktopRendererEventChannel.DbChanged,
          {}
        );
      }
    } catch (e: unknown) {
      if (!shouldContinue()) {
        return true;
      }
      deps.log(
        `data-revision rebuild result hand-off failed: ${e instanceof Error ? e.message : String(e)}`
      );
    }
    return false;
  };

  const runPostBackfillMaintenance = async (
    shouldContinue: () => boolean
  ): Promise<void> => {
    const unauthoredRemoved =
      await deps.agentDatabase.removeUnauthoredBranchPrLinks();
    if (!shouldContinue()) {
      return;
    }
    const linked = await deps.agentDatabase.propagateAllBranchPrLinks();
    if (!shouldContinue()) {
      return;
    }
    if (unauthoredRemoved > 0 || linked > 0) {
      sendToRendererWindow(
        deps.getWindow(),
        DesktopRendererEventChannel.DbChanged,
        {}
      );
    }
  };

  const runArtifactLinkBackfillMaintenance = async (
    shouldContinue: () => boolean
  ): Promise<void> => {
    try {
      await runArtifactLinkBackfillRuntimeBoundary({
        invokeStoreOp: deps.invokeStoreOp,
        shouldContinue,
        getWindow: deps.getWindow,
      });
    } catch (e: unknown) {
      if (!shouldContinue()) {
        return;
      }
      deps.log(
        `artifact-link backfill failed: ${e instanceof Error ? e.message : String(e)}`
      );
      return;
    }
    if (!shouldContinue()) {
      return;
    }
    await runPostBackfillMaintenance(shouldContinue);
  };

  const runActivitySegmentBackfillMaintenance = async (
    shouldContinue: () => boolean
  ): Promise<void> => {
    try {
      await runActivitySegmentBackfillRuntimeBoundary({
        invokeStoreOp: deps.invokeStoreOp,
        shouldContinue,
        getWindow: deps.getWindow,
      });
    } catch (e: unknown) {
      if (!shouldContinue()) {
        return;
      }
      deps.log(
        `activity-segment backfill failed: ${e instanceof Error ? e.message : String(e)}`
      );
    }
  };

  const runMaintenancePass = async (
    shouldContinue: () => boolean,
    label: string,
    pass: () => Promise<unknown>
  ): Promise<void> => {
    try {
      await pass();
    } catch (error: unknown) {
      if (!shouldContinue()) {
        return;
      }
      deps.log(
        `${label} failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  };

  return { runPostBootMaintenance };
}

export function rebuildParseSource(
  getHistoricalParseRunner: () => HistoricalParseRunner | null,
  onIngestFailure?: (reason: ImportIngestFailure) => void
): (
  collector: HarnessCollector,
  source: string,
  parsePolicy?: ParsePolicy
) => Promise<NormalizedSession[]> {
  return async (collector, source, parsePolicy) => {
    try {
      const runner = getHistoricalParseRunner();
      if (!runner) {
        return await collector.parse(source);
      }
      const result = await runner.parseSource(
        collector.key,
        source,
        undefined,
        undefined,
        parsePolicy
      );
      await applyParseSideReport(
        collector,
        result,
        CollectorParseScope.Rebuild,
        source
      );
      return result.sessions;
    } catch (error) {
      if (isHistoricalParseWorkerParserOutputError(error)) {
        reportIngestFailure(
          onIngestFailure,
          ImportIngestFailure.SourceParseThrew
        );
      }
      throw error;
    }
  };
}
