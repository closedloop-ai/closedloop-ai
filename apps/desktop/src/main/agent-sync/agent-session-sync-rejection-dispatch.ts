import { SyncReason } from "@closedloop-ai/telemetry-contract/sync";
import {
  type AgentSessionSyncMode,
  SYNC_ACK_DETAIL_MAX_CHARS,
} from "@repo/api/src/types/agent-session";
import type {
  DesktopAgentSessionsAck,
  DesktopAgentSessionsAckReason as DesktopAgentSessionsAckReasonType,
} from "../cloud/cloud-protocol.js";
import {
  DesktopAgentSessionsAckReason,
  UNKNOWN_ACK_REASON,
} from "../cloud/cloud-protocol.js";
import type { LaneEnvironmentalDeferState } from "../sync/lane-environmental-defer.js";
import type { BoundedFailureFoldConfig } from "./agent-session-sync-ack-fold.js";
import { SessionEnvironmentalDeferClass } from "./agent-session-sync-lane-stall-fold.js";
import {
  formatBytes,
  sanitizeUntrustedServerText,
} from "./agent-session-sync-service-helpers.js";
import {
  applyValidationFailure,
  type ValidationFailureDeps,
} from "./agent-session-sync-validation-failure.js";

export type RejectedAgentSessionsAck = Extract<
  DesktopAgentSessionsAck,
  { accepted: false }
>;

export type RejectedAckDispatchInput = {
  ack: RejectedAgentSessionsAck;
  ids: string[];
  syncMode: AgentSessionSyncMode;
  payloadBytes: number;
  multiPartEnvelope: boolean;
};

export type RejectedAckDispatchDeps = {
  nextRetryAfterMs: Map<string, number>;
  applyBoundedFold: (config: BoundedFailureFoldConfig) => void;
  validationFailureDeps: () => ValidationFailureDeps;
  applyLaneStallFold: (input: {
    ids: string[];
    syncMode: AgentSessionSyncMode;
    payloadBytes: number;
    deferClass: SessionEnvironmentalDeferClass;
    retryAfterMs?: number;
  }) => Promise<void>;
  transportTimeoutFoldPolicy: () => Omit<
    BoundedFailureFoldConfig,
    "ids" | "syncMode" | "payloadBytes"
  >;
  deferLaneEnvironmental: (
    ids: readonly string[],
    reason: SyncReason,
    retryAfterMs?: number
  ) => LaneEnvironmentalDeferState;
  noteLaneAnswered: (ids: string[]) => void;
  noteTransportLoss: (cause: string) => void;
  pauseForFeatureDisabled: () => void;
  logInfo: (message: string) => void;
  logWarn: (message: string) => void;
};

export async function dispatchRejectedAck(
  input: RejectedAckDispatchInput,
  deps: RejectedAckDispatchDeps
): Promise<void> {
  const { ack, ids, syncMode, payloadBytes, multiPartEnvelope } = input;
  if (ack.reason === DesktopAgentSessionsAckReason.ValidationFailed) {
    deps.noteLaneAnswered(ids);
    applyValidationFailure(
      {
        syncMode,
        ids,
        payloadBytes,
        multiPartEnvelope,
        ...(ack.detail ? { detail: ack.detail } : {}),
      },
      deps.validationFailureDeps()
    );
    return;
  }
  if (ack.reason === DesktopAgentSessionsAckReason.FeatureDisabled) {
    deps.pauseForFeatureDisabled();
    deps.logInfo(
      "pausing agent-session sync until readiness is regained because the server rejected agent-session batches with feature_disabled"
    );
    return;
  }
  if (ack.reason === DesktopAgentSessionsAckReason.Unauthenticated) {
    const deferred = deps.deferLaneEnvironmental(
      ids,
      SyncReason.Unauthenticated,
      ack.retryAfterMs
    );
    deps.logInfo(
      `agent-session batch (${syncMode}, ~${formatBytes(payloadBytes)}) rejected as unauthenticated; ` +
        `${describeLaneDefer(ids.length, deferred)} until the desktop session refreshes`
    );
    return;
  }
  if (ack.reason === DesktopAgentSessionsAckReason.TargetNotOwned) {
    const deferred = deps.deferLaneEnvironmental(
      ids,
      SyncReason.TargetNotOwned,
      ack.retryAfterMs
    );
    deps.logWarn(
      `agent-session batch (${syncMode}, ~${formatBytes(payloadBytes)}) rejected: computeTargetId not owned by the authenticated identity; ` +
        `${describeLaneDefer(ids.length, deferred)} awaiting identity re-resolution`
    );
    return;
  }
  await dispatchTransientRejection(input, ack.reason, deps);
}

async function dispatchTransientRejection(
  input: RejectedAckDispatchInput,
  reason: TransientRejectionReason,
  deps: RejectedAckDispatchDeps
): Promise<void> {
  const { ids, syncMode, payloadBytes } = input;
  if (reason === DesktopAgentSessionsAckReason.AckTimeout) {
    await deps.applyLaneStallFold({
      ids,
      syncMode,
      payloadBytes,
      deferClass: SessionEnvironmentalDeferClass.AckTimeout,
      retryAfterMs: input.ack.retryAfterMs,
    });
    return;
  }
  if (reason === DesktopAgentSessionsAckReason.TransportTimeout) {
    deps.applyBoundedFold({
      ids,
      syncMode,
      payloadBytes,
      ...deps.transportTimeoutFoldPolicy(),
    });
    return;
  }
  if (reason === DesktopAgentSessionsAckReason.RateLimited) {
    await deps.applyLaneStallFold({
      ids,
      syncMode,
      payloadBytes,
      deferClass: SessionEnvironmentalDeferClass.RateLimited,
      retryAfterMs: input.ack.retryAfterMs,
    });
    return;
  }
  if (reason === DesktopAgentSessionsAckReason.TransportUnavailable) {
    deps.noteTransportLoss("cloud transport unavailable");
    const deferred = deps.deferLaneEnvironmental(
      ids,
      SyncReason.TransportUnavailable,
      input.ack.retryAfterMs
    );
    deps.logInfo(
      `agent-session batch (${syncMode}, ~${formatBytes(payloadBytes)}) transport_unavailable (no compute target); ` +
        `${describeLaneDefer(ids.length, deferred)} until a compute target resolves`
    );
    return;
  }
  if (reason === DesktopAgentSessionsAckReason.IngestionFailed) {
    await deps.applyLaneStallFold({
      ids,
      syncMode,
      payloadBytes,
      deferClass: SessionEnvironmentalDeferClass.IngestionFailed,
      retryAfterMs: input.ack.retryAfterMs,
    });
    return;
  }
  if (reason === UNKNOWN_ACK_REASON) {
    await deferUnrecognizedReason(input, deps, input.ack.unrecognizedReason);
    return;
  }
  const unmappedKnownReason: never = reason;
  await deferUnrecognizedReason(input, deps, String(unmappedKnownReason));
}

function deferUnrecognizedReason(
  input: RejectedAckDispatchInput,
  deps: RejectedAckDispatchDeps,
  namedReason: string | undefined
): Promise<void> {
  const { ids, syncMode, payloadBytes } = input;
  const named = namedReason
    ? ` (${sanitizeUntrustedServerText(namedReason, SYNC_ACK_DETAIL_MAX_CHARS)})`
    : "";
  deps.logWarn(
    `agent-session batch (${syncMode}, ~${formatBytes(payloadBytes)}) rejected with an ack reason this build does not recognize` +
      `${named}; treating it as environmental and deferring ${ids.length} session(s) with budgets intact`
  );
  return deps.applyLaneStallFold({
    ids,
    syncMode,
    payloadBytes,
    deferClass: SessionEnvironmentalDeferClass.UnknownAckReason,
    retryAfterMs: input.ack.retryAfterMs,
  });
}

export function describeLaneDefer(
  sessionCount: number,
  deferred: LaneEnvironmentalDeferState
): string {
  const waitSeconds = Math.round(
    Math.max(0, deferred.nextAttemptAtMs - Date.now()) / 1000
  );
  const stalledSeconds = Math.round(deferred.elapsedMs / 1000);
  const givenUp = deferred.givenUp
    ? " — the lane has GIVEN UP and is stamped durably until a sign-in, an org-policy change or the re-arm window"
    : "";
  return (
    `deferring ${sessionCount} session(s) for ${waitSeconds}s with retry budgets intact ` +
    `(lane stalled ${stalledSeconds}s)${givenUp}`
  );
}

type TransientRejectionReason = Exclude<
  DesktopAgentSessionsAckReasonType | typeof UNKNOWN_ACK_REASON,
  | typeof DesktopAgentSessionsAckReason.FeatureDisabled
  | typeof DesktopAgentSessionsAckReason.TargetNotOwned
  | typeof DesktopAgentSessionsAckReason.Unauthenticated
  | typeof DesktopAgentSessionsAckReason.ValidationFailed
>;
