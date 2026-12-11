import { randomUUID } from "node:crypto";
import { SyncReason } from "@closedloop-ai/telemetry-contract/sync";
import { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";
import type { TransitionLogger } from "../diagnostics/component-sync-diagnostics.js";
import type { LaneEnvironmentalDeferGate } from "../sync/lane-environmental-defer.js";
import type { ComponentLaneGiveUp } from "./agent-component-lane-give-up.js";
import type {
  ComponentSyncDeadLetterTracker,
  ComponentSyncSendResult,
} from "./agent-component-sync-dead-letter.js";
import {
  ComponentSyncSendOutcome,
  recoverComponentDeadLetters,
} from "./agent-component-sync-dead-letter.js";
import type {
  AgentComponentSyncLaneOptions,
  ComponentDeadLetterRecoveryInput,
} from "./agent-component-sync-lane-contract.js";
import {
  AGENT_COMPONENT_BATCH_SIZE,
  AGENT_COMPONENT_SYNC_SCHEMA_VERSION,
} from "./agent-session-sync-source.js";
import { componentRecoveryBatchEvent } from "./sync-lane-cloud-health.js";

export type ComponentDrainedCursorRecoveryDeps = {
  deadLetters: ComponentSyncDeadLetterTracker;
  giveUpStamp: ComponentLaneGiveUp;
  environmentalDefer: LaneEnvironmentalDeferGate;
  diag: TransitionLogger;
  onBatchTelemetry: AgentComponentSyncLaneOptions["onComponentSyncBatchTelemetry"];
  persistDeadLetterSnapshot: (sourceKey: string) => void;
};

const TAG = "agent-session-sync";

export async function recoverDeadLettersOnDrainedCursor(
  deps: ComponentDrainedCursorRecoveryDeps,
  input: ComponentDeadLetterRecoveryInput
): Promise<void> {
  const {
    sendComponents,
    loadComponentRows,
    isCurrent,
    sinceTs,
    sinceId,
    sourceKey,
  } = input;
  const stillCurrent = () => !isCurrent || isCurrent();
  const revisionBeforeRecovery = deps.deadLetters.revision;
  const recovered = await recoverComponentDeadLetters({
    tracker: deps.deadLetters,
    batchLimit: AGENT_COMPONENT_BATCH_SIZE,
    loadComponentRows: async (ids) => {
      try {
        return await loadComponentRows(ids);
      } catch (error) {
        deps.giveUpStamp.noteLocalReadFailed(Date.now(), stillCurrent);
        throw error;
      }
    },
    sendComponents: async (components) => {
      let result: ComponentSyncSendResult;
      try {
        result = await sendComponents({
          schemaVersion: AGENT_COMPONENT_SYNC_SCHEMA_VERSION,
          batchId: randomUUID(),
          syncMode: AgentSessionSyncMode.Incremental,
          componentCount: components.length,
          components,
        });
      } catch (error) {
        if (stillCurrent()) {
          deps.giveUpStamp.noteEnvironmentalOutcome(
            deps.environmentalDefer.noteEnvironmentalFailure(Date.now()),
            SyncReason.TransportError
          );
        }
        throw error;
      }
      if (stillCurrent()) {
        if (result.outcome === ComponentSyncSendOutcome.LaneFailure) {
          deps.giveUpStamp.noteEnvironmentalOutcome(
            deps.environmentalDefer.noteEnvironmentalFailure(
              Date.now(),
              result.retryAfterMs
            ),
            result.reason ?? SyncReason.TransportError
          );
        } else {
          deps.environmentalDefer.noteLaneAnswered();
        }
      }
      deps.onBatchTelemetry?.(
        componentRecoveryBatchEvent(result.outcome, result.reason)
      );
      return result;
    },
    diag: deps.diag,
    logTag: TAG,
    isCurrent,
  });
  if (deps.deadLetters.revision !== revisionBeforeRecovery && isCurrent()) {
    deps.persistDeadLetterSnapshot(sourceKey);
  }
  if (!recovered) {
    if (stillCurrent()) {
      deps.environmentalDefer.noteLaneAnswered();
    }
    deps.diag.note(
      "info",
      "cursor-empty",
      `no components after keyset (${sinceTs || "epoch"}, ${sinceId || "-"}); nothing to upload`
    );
  }
}
