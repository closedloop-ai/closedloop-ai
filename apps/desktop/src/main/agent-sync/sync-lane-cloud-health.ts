import { SyncLane, SyncReason } from "@closedloop-ai/telemetry-contract/sync";
import { AgentComponentInvocationSyncRejectReason } from "@repo/api/src/types/agent-component-invocation";
import { DesktopAgentComponentInvocationSyncRestErrorCode } from "@repo/api/src/types/desktop-write-lane";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { clampNonNegativeCount } from "@repo/api/src/utils/math";
import type { AgentComponentInvocationSyncClientResult } from "../dashboard/desktop-agent-component-invocations-client.js";
import {
  type DesktopSyncBatchEventInput,
  DesktopSyncBatchOutcome,
} from "../telemetry/app-otel-runtime.js";
import { ComponentSyncSendOutcome } from "./agent-component-sync-dead-letter.js";

export type SyncLaneBatchEvent = DesktopSyncBatchEventInput & {
  lane: SyncLane;
};

export type SyncLaneBatchEmit = (event: SyncLaneBatchEvent) => void;

const INVOCATION_REJECT_SYNC_REASON: Record<
  AgentComponentInvocationSyncRejectReason,
  SyncReason
> = {
  [AgentComponentInvocationSyncRejectReason.ProtocolUnsupported]:
    SyncReason.ProtocolUnsupported,
  [AgentComponentInvocationSyncRejectReason.SessionMissing]:
    SyncReason.SessionMissing,
  [AgentComponentInvocationSyncRejectReason.ValidationFailed]:
    SyncReason.ValidationFailed,
  [AgentComponentInvocationSyncRejectReason.PartConflict]:
    SyncReason.PartConflict,
  [AgentComponentInvocationSyncRejectReason.GenerationConflict]:
    SyncReason.GenerationConflict,
  [AgentComponentInvocationSyncRejectReason.IngestionFailed]:
    SyncReason.IngestionFailed,
  [AgentComponentInvocationSyncRejectReason.RateLimited]:
    SyncReason.RateLimited,
};

const HTTP_STATUS_SYNC_REASON = new Map<number, SyncReason>([
  [400, SyncReason.ValidationFailed],
  [401, SyncReason.Unauthenticated],
  [403, SyncReason.TargetNotOwned],
  [404, SyncReason.SessionMissing],
  [408, SyncReason.AckTimeout],
  [409, SyncReason.UploadConflict],
  [413, SyncReason.LocallyOversized],
  [422, SyncReason.ValidationFailed],
  [429, SyncReason.RateLimited],
]);

export function syncReasonForHttpStatus(
  status: number | undefined
): SyncReason {
  if (status === undefined) {
    return SyncReason.TransportError;
  }
  const mapped = HTTP_STATUS_SYNC_REASON.get(status);
  if (mapped) {
    return mapped;
  }
  return status >= 500 ? SyncReason.IngestionFailed : SyncReason.TransportError;
}

export function invocationPartBatchEvent(
  result: AgentComponentInvocationSyncClientResult
): SyncLaneBatchEvent {
  if (result.kind === "unavailable") {
    return {
      lane: SyncLane.InvocationParts,
      outcome: DesktopSyncBatchOutcome.Failure,
      reason: SyncReason.TransportUnavailable,
    };
  }
  if (result.kind === "retry") {
    return {
      lane: SyncLane.InvocationParts,
      outcome: DesktopSyncBatchOutcome.Failure,
      reason: invocationRetrySyncReason(result.status, result.forbiddenCode),
    };
  }
  if (result.ack.accepted) {
    return {
      lane: SyncLane.InvocationParts,
      outcome: DesktopSyncBatchOutcome.Success,
    };
  }
  return {
    lane: SyncLane.InvocationParts,
    outcome: DesktopSyncBatchOutcome.Failure,
    reason:
      INVOCATION_REJECT_SYNC_REASON[result.ack.reason] ??
      SyncReason.IngestionFailed,
  };
}

export function sessionMetadataBatchEvent(
  event: DesktopSyncBatchEventInput,
  deadLetteredCount: number | undefined
): SyncLaneBatchEvent {
  const carriesDepth =
    event.outcome === DesktopSyncBatchOutcome.DeadLetter &&
    deadLetteredCount !== undefined;
  return {
    ...event,
    lane: SyncLane.SessionMetadata,
    ...(carriesDepth
      ? { deadLetteredCount: clampNonNegativeCount(deadLetteredCount) }
      : {}),
  };
}

export function componentInventoryBatchEvent(input: {
  laneFailureReason?: SyncReason;
  rejectedReason?: SyncReason;
  deadLettered?: boolean;
  deadLetteredCount?: number;
}): SyncLaneBatchEvent {
  if (input.laneFailureReason) {
    return {
      lane: SyncLane.ComponentInventory,
      outcome: DesktopSyncBatchOutcome.Failure,
      reason: input.laneFailureReason,
    };
  }
  if (input.rejectedReason) {
    return {
      lane: SyncLane.ComponentInventory,
      outcome: input.deadLettered
        ? DesktopSyncBatchOutcome.DeadLetter
        : DesktopSyncBatchOutcome.Failure,
      reason: input.rejectedReason,
      ...(input.deadLettered && input.deadLetteredCount !== undefined
        ? { deadLetteredCount: clampNonNegativeCount(input.deadLetteredCount) }
        : {}),
    };
  }
  return {
    lane: SyncLane.ComponentInventory,
    outcome: DesktopSyncBatchOutcome.Success,
  };
}

export function transcriptArchiveBatchEvent(input: {
  failed: boolean;
  dead?: boolean;
  reason?: SyncReason;
}): SyncLaneBatchEvent {
  if (!input.failed) {
    return {
      lane: SyncLane.TranscriptArchive,
      outcome: DesktopSyncBatchOutcome.Success,
    };
  }
  return {
    lane: SyncLane.TranscriptArchive,
    outcome: input.dead
      ? DesktopSyncBatchOutcome.DeadLetter
      : DesktopSyncBatchOutcome.Failure,
    reason: input.reason ?? SyncReason.TransportError,
  };
}

export function componentRecoveryBatchEvent(
  outcome: ComponentSyncSendOutcome,
  reason: SyncReason | undefined
): SyncLaneBatchEvent {
  if (outcome === ComponentSyncSendOutcome.Accepted) {
    return {
      lane: SyncLane.ComponentInventory,
      outcome: DesktopSyncBatchOutcome.Success,
    };
  }
  return {
    lane: SyncLane.ComponentInventory,
    outcome: DesktopSyncBatchOutcome.Failure,
    reason: reason ?? SyncReason.TransportError,
  };
}

const PERMANENT_SKIP_SYNC_REASON: Record<TranscriptSkipReason, SyncReason> = {
  [TranscriptSkipReason.TooLarge]: SyncReason.LocallyOversized,
  [TranscriptSkipReason.SourceGone]: SyncReason.SourceMissing,
  [TranscriptSkipReason.MaterializedSourceUnavailable]:
    SyncReason.SourceMissing,
  [TranscriptSkipReason.RetriesExhausted]: SyncReason.TransportError,
  [TranscriptSkipReason.EnvironmentUnavailable]: SyncReason.LaneGaveUp,
};

export function permanentSkipSyncReason(
  cause: TranscriptSkipReason | undefined
): SyncReason {
  if (cause === undefined) {
    return SyncReason.TransportError;
  }
  return PERMANENT_SKIP_SYNC_REASON[cause] ?? SyncReason.TransportError;
}

const INVOCATION_RETRY_STATUS_SYNC_REASON = new Map<number, SyncReason>([
  [404, SyncReason.TransportUnavailable],
]);

const INVOCATION_FORBIDDEN_CODE_SYNC_REASON: Record<
  DesktopAgentComponentInvocationSyncRestErrorCode,
  SyncReason
> = {
  [DesktopAgentComponentInvocationSyncRestErrorCode.FeatureDisabled]:
    SyncReason.FeatureDisabled,
  [DesktopAgentComponentInvocationSyncRestErrorCode.TargetNotOwned]:
    SyncReason.TargetNotOwned,
};

function invocationRetrySyncReason(
  status: number | undefined,
  forbiddenCode: DesktopAgentComponentInvocationSyncRestErrorCode | undefined
): SyncReason {
  if (forbiddenCode !== undefined) {
    return INVOCATION_FORBIDDEN_CODE_SYNC_REASON[forbiddenCode];
  }
  const laneReason =
    status === undefined
      ? undefined
      : INVOCATION_RETRY_STATUS_SYNC_REASON.get(status);
  return laneReason ?? syncReasonForHttpStatus(status);
}
