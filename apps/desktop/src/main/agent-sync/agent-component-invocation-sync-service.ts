import type {
  AgentComponentInvocationSyncAck,
  AgentComponentInvocationSyncPart,
  AgentComponentInvocationSyncRejectReason,
} from "@repo/api/src/types/agent-component-invocation";
import { AgentComponentInvocationSyncRejectReason as InvocationRejectReason } from "@repo/api/src/types/agent-component-invocation";
import type { InvocationSyncParent } from "@repo/api/src/types/invocation-sync-diagnostics";
import {
  laneStallDelayMs,
  laneStallWindow,
} from "../../shared/lane-stall-clock.js";
import type { AgentComponentInvocationSyncClientResult } from "../dashboard/desktop-agent-component-invocations-client.js";
import {
  decideOutboxFailure,
  OutboxFailureOutcome,
} from "../sync/durable-outbox.js";
import type { SignedInUserIdentity } from "../util/user-identity.js";
import {
  AGENT_COMPONENT_INVOCATION_SYNC_OUTBOX_TABLE,
  AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
  AgentComponentInvocationSyncLocalError,
  buildAgentComponentInvocationSyncSourceKey,
} from "./agent-component-invocation-sync-constants.js";
import {
  ackMatchesPart,
  readLaneStallOrigin,
} from "./agent-component-invocation-sync-service-helpers.js";
import type { AgentSessionSyncSource } from "./agent-session-sync-source.js";
import {
  INVOCATION_ACK_MISMATCH_REASON,
  isInvocationDeadLetterRecoveryCause,
  isInvocationEnvironmentalRejectionReason,
  RETRY_BASE_MS,
  RETRY_MAX_MS,
  rejectionBudgetForRow,
  SessionMissingRetryHorizon,
  terminalCauseForRejection,
} from "./invocation-sync-rejection-policy.js";

const SYNC_INTERVAL_MS = 5000;
const READY_PART_LIMIT = 10;
const PREPARE_SESSION_LIMIT = 10;

const MAX_CONSECUTIVE_PROMOTION_DEFERRALS = 12;

export type AgentComponentInvocationSyncSource = {
  loadInvocationSyncParents?(
    sessionSourceKey: string,
    sessionIds: string[]
  ): Promise<InvocationSyncParent[]>;
  prepareInvocationSyncTarget(
    sourceKey: string,
    templateSourceKey: string,
    sessionLimit: number,
    identity?: SignedInUserIdentity | null
  ): Promise<void>;
  loadReadyInvocationSyncParts(
    sourceKey: string,
    now: string,
    limit: number
  ): Promise<AgentComponentInvocationSyncOutboxEntry[]>;
  recoverInvocationSyncDeadLetters(
    sourceKey: string,
    now: string,
    limit: number
  ): Promise<AgentComponentInvocationSyncDeadLetterRecoveryResult>;
  recordInvocationSyncRetry(
    sourceKey: string,
    part: AgentComponentInvocationSyncPart,
    retry: AgentComponentInvocationSyncRetryWrite
  ): Promise<void>;
  clearAcknowledgedInvocationSyncPart(
    sourceKey: string,
    ack: Pick<
      AgentComponentInvocationSyncAck,
      "externalGenerationId" | "partIndex" | "partHash"
    >
  ): Promise<boolean>;
  deadLetterInvocationSyncPart(
    sourceKey: string,
    part: AgentComponentInvocationSyncPart,
    deadLetter: AgentComponentInvocationSyncDeadLetterWrite
  ): Promise<boolean>;
};

export type AgentComponentInvocationSyncRetryWrite = {
  attemptCount: number;
  permanentAttemptCount: number;
  nextAttemptAt: string;
  error: string;
  laneStalledSince: string | null;
};

export type AgentComponentInvocationSyncDeadLetterWrite = {
  attemptCount: number;
  permanentAttemptCount: number;
  error: string;
};

export type AgentComponentInvocationSyncDeadLetterRecoveryResult = {
  recoveredParts: number;
  cappedParts: number;
  quarantinedParts: number;
};

export type AgentComponentInvocationSyncOutboxEntry = {
  part: AgentComponentInvocationSyncPart;
  attemptCount: number;
  permanentAttemptCount: number;
  laneStalledSince: string | null;
  deadLetterRecoveryCount: number;
  createdAt: string;
};

export type AgentComponentInvocationSyncServiceOptions = {
  isReady: () => boolean;
  getSource: () => AgentComponentInvocationSyncSource | null;
  getComputeTargetId: () => string | null;
  getSyncIdentity?: () => SignedInUserIdentity | null;
  sendPart: (
    part: AgentComponentInvocationSyncPart,
    computeTargetId: string
  ) => Promise<AgentComponentInvocationSyncClientResult>;
  onSessionMissingParts?: (
    entries: AgentComponentInvocationSyncOutboxEntry[],
    computeTargetId: string,
    source: AgentComponentInvocationSyncSource,
    canStillSend: () => boolean
  ) => Promise<void>;
  waitForBackgroundSlot?: () => Promise<void>;
  now?: () => Date;
  log?: (message: string) => void;
  onSyncError?: (error: unknown) => void;
};

export class AgentComponentInvocationSyncService {
  private readonly options: AgentComponentInvocationSyncServiceOptions;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private syncTask: Promise<void> | null = null;
  private started = false;
  private syncing = false;
  private deadLetteredParts = 0;
  private lastRecoveryCapReport: {
    sourceKey: string;
    cappedParts: number;
  } | null = null;
  private promotionDeferrals = 0;

  constructor(options: AgentComponentInvocationSyncServiceOptions) {
    this.options = options;
  }

  get deadLetteredPartCount(): number {
    return this.deadLetteredParts;
  }

  start(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    this.refresh();
  }

  stop(): void {
    this.started = false;
    this.clearTimer();
    this.deadLetteredParts = 0;
    this.promotionDeferrals = 0;
    this.lastRecoveryCapReport = null;
  }

  refresh(): void {
    if (!(this.started && this.options.isReady())) {
      this.clearTimer();
      return;
    }
    if (this.syncTask) {
      return;
    }
    this.clearTimer();
    this.syncTask = this.syncOnce()
      .catch((error: unknown) => {
        const onSyncError = this.options.onSyncError;
        if (onSyncError) {
          try {
            onSyncError(error);
          } catch {}
        }
      })
      .finally(() => {
        this.syncTask = null;
        this.schedule();
      });
  }

  async syncOnce(): Promise<void> {
    if (this.syncing || !this.options.isReady()) {
      return;
    }
    const source = this.options.getSource();
    const computeTargetId = this.options.getComputeTargetId();
    if (!(source && computeTargetId)) {
      return;
    }
    const sourceKey =
      buildAgentComponentInvocationSyncSourceKey(computeTargetId);
    this.syncing = true;
    try {
      await this.options.waitForBackgroundSlot?.();
      if (!this.canStillSend(computeTargetId)) {
        return;
      }
      const now = this.now();
      await this.recoverDeadLetters(source, sourceKey, now.toISOString());
      if (!this.canStillSend(computeTargetId)) {
        return;
      }
      let entries = await source.loadReadyInvocationSyncParts(
        sourceKey,
        now.toISOString(),
        READY_PART_LIMIT
      );
      const promotionStarved =
        this.promotionDeferrals >= MAX_CONSECUTIVE_PROMOTION_DEFERRALS;
      if (entries.length === 0 || promotionStarved) {
        this.promotionDeferrals = 0;
        await source.prepareInvocationSyncTarget(
          sourceKey,
          AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
          PREPARE_SESSION_LIMIT,
          this.options.getSyncIdentity?.() ?? null
        );
        if (entries.length === 0) {
          entries = await source.loadReadyInvocationSyncParts(
            sourceKey,
            now.toISOString(),
            READY_PART_LIMIT
          );
        }
      } else {
        this.promotionDeferrals += 1;
        this.options.log?.(
          "component prepare skipped this tick: ready parts already materialized"
        );
      }
      const missingParents: AgentComponentInvocationSyncOutboxEntry[] = [];
      try {
        for (const entry of entries) {
          if (!this.canStillSend(computeTargetId)) {
            return;
          }
          if (await this.syncPart(source, sourceKey, computeTargetId, entry)) {
            missingParents.push(entry);
          }
        }
      } finally {
        await this.reportMissingParents(
          missingParents,
          computeTargetId,
          source
        );
      }
    } finally {
      this.syncing = false;
    }
  }

  private canStillSend(computeTargetId: string): boolean {
    return (
      this.options.isReady() &&
      this.options.getComputeTargetId() === computeTargetId
    );
  }

  private async recoverDeadLetters(
    source: AgentComponentInvocationSyncSource,
    sourceKey: string,
    nowIso: string
  ): Promise<void> {
    const recovery = await source.recoverInvocationSyncDeadLetters(
      sourceKey,
      nowIso,
      READY_PART_LIMIT
    );
    const previousCappedParts =
      this.lastRecoveryCapReport?.sourceKey === sourceKey
        ? this.lastRecoveryCapReport.cappedParts
        : 0;
    const cappedPartsChanged = recovery.cappedParts !== previousCappedParts;
    this.lastRecoveryCapReport = {
      sourceKey,
      cappedParts: recovery.cappedParts,
    };
    if (
      recovery.recoveredParts > 0 ||
      recovery.quarantinedParts > 0 ||
      cappedPartsChanged
    ) {
      this.options.log?.(
        `invocation dead-letter recovery pass: sourceKey=${sourceKey} recovered=${recovery.recoveredParts} capped=${recovery.cappedParts} quarantined=${recovery.quarantinedParts}`
      );
    }
  }

  private async syncPart(
    source: AgentComponentInvocationSyncSource,
    sourceKey: string,
    computeTargetId: string,
    entry: AgentComponentInvocationSyncOutboxEntry
  ): Promise<boolean> {
    const { part } = entry;
    const result: AgentComponentInvocationSyncClientResult = await this.options
      .sendPart(part, computeTargetId)
      .catch((error: unknown) => ({
        kind: "retry" as const,
        error: error instanceof Error ? error.message : String(error),
      }));
    if (result.kind === "unavailable") {
      await this.recordEnvironmentalRetry(
        source,
        sourceKey,
        entry,
        "protocol_unavailable",
        result.retryAfterMs
      );
      return false;
    }
    if (result.kind === "retry") {
      await this.recordEnvironmentalRetry(
        source,
        sourceKey,
        entry,
        result.error,
        result.retryAfterMs
      );
      return false;
    }
    if (!ackMatchesPart(result.ack, part)) {
      await this.recordEnvironmentalRetry(
        source,
        sourceKey,
        entry,
        INVOCATION_ACK_MISMATCH_REASON
      );
      return false;
    }
    if (!result.ack.accepted) {
      await this.handleRejectedAck(source, sourceKey, entry, result.ack.reason);
      return result.ack.reason === InvocationRejectReason.SessionMissing;
    }
    await source.clearAcknowledgedInvocationSyncPart(sourceKey, result.ack);
    return false;
  }

  private async handleRejectedAck(
    source: AgentComponentInvocationSyncSource,
    sourceKey: string,
    entry: AgentComponentInvocationSyncOutboxEntry,
    reason: AgentComponentInvocationSyncRejectReason
  ): Promise<void> {
    if (isInvocationEnvironmentalRejectionReason(reason)) {
      await this.recordEnvironmentalRetry(source, sourceKey, entry, reason);
      return;
    }
    const nowMs = this.now().getTime();
    const budget = rejectionBudgetForRow({
      reason,
      createdAt: entry.createdAt,
      nowMs,
    });
    const attemptCount = budget.permanent
      ? entry.permanentAttemptCount
      : entry.attemptCount;
    const decision = decideOutboxFailure({
      attemptCount,
      maxAttempts: budget.maxAttempts,
      permanent: budget.permanent,
      nowMs,
      baseMs: RETRY_BASE_MS,
      maxMs: RETRY_MAX_MS,
    });
    if (decision.outcome === OutboxFailureOutcome.DeadLetter) {
      await this.quarantinePart({
        source,
        sourceKey,
        part: entry.part,
        attemptCount: entry.attemptCount,
        permanentAttemptCount: budget.permanent
          ? decision.attemptCount
          : entry.permanentAttemptCount,
        ackReason: reason,
        terminalCause: terminalCauseForRejection({
          ackReason: reason,
          horizon: budget.sessionMissingHorizon,
        }),
        corruptDurabilityField:
          budget.sessionMissingHorizon ===
          SessionMissingRetryHorizon.InvalidTimestamp
            ? "created_at"
            : null,
      });
      return;
    }
    await source.recordInvocationSyncRetry(sourceKey, entry.part, {
      attemptCount: budget.permanent
        ? entry.attemptCount
        : decision.attemptCount,
      permanentAttemptCount: budget.permanent
        ? decision.attemptCount
        : entry.permanentAttemptCount,
      nextAttemptAt: new Date(decision.nextAttemptAtMs).toISOString(),
      error: reason,
      laneStalledSince: null,
    });
  }

  private async quarantinePart(input: {
    source: AgentComponentInvocationSyncSource;
    sourceKey: string;
    part: AgentComponentInvocationSyncPart;
    attemptCount: number;
    permanentAttemptCount: number;
    ackReason: string;
    terminalCause: string;
    corruptDurabilityField: "created_at" | "lane_stalled_since" | null;
  }): Promise<void> {
    const { part, sourceKey } = input;
    const deadLettered = await input.source.deadLetterInvocationSyncPart(
      sourceKey,
      part,
      {
        attemptCount: input.attemptCount,
        permanentAttemptCount: input.permanentAttemptCount,
        error: input.terminalCause,
      }
    );
    if (!deadLettered) {
      return;
    }
    this.deadLetteredParts += 1;
    const recoveryState = isInvocationDeadLetterRecoveryCause(
      input.terminalCause
    )
      ? "eligible for in-place recovery after the durable dead-letter backoff"
      : "not eligible for in-place recovery";
    this.options.log?.(
      `invocation part dead-lettered: sourceKey=${sourceKey} session=${part.externalSessionId} generation=${part.externalGenerationId} part=${part.partIndex + 1}/${part.partCount} reason=${input.ackReason} cause=${input.terminalCause}; ${recoveryState} (dead-lettered parts this run: ${this.deadLetteredParts})`
    );
    if (input.corruptDurabilityField) {
      this.options.log?.(
        `invocation outbox row quarantined for an unreadable ${input.corruptDurabilityField}: session=${part.externalSessionId} generation=${part.externalGenerationId} part=${part.partIndex + 1}/${part.partCount} sourceKey=${sourceKey}; durable retry bookkeeping could not be evaluated honestly, so it was terminalized rather than overwritten. Reported to the monitored store-integrity event as ${AGENT_COMPONENT_INVOCATION_SYNC_OUTBOX_TABLE}.`
      );
    }
  }

  private async recordEnvironmentalRetry(
    source: AgentComponentInvocationSyncSource,
    sourceKey: string,
    entry: AgentComponentInvocationSyncOutboxEntry,
    error: string,
    retryAfterMs?: number
  ): Promise<void> {
    const nowMs = this.now().getTime();
    const stallOrigin = readLaneStallOrigin(entry.laneStalledSince);
    if (stallOrigin.kind === "invalid") {
      await this.quarantinePart({
        source,
        sourceKey,
        part: entry.part,
        attemptCount: entry.attemptCount,
        permanentAttemptCount: entry.permanentAttemptCount,
        ackReason: error,
        terminalCause:
          AgentComponentInvocationSyncLocalError.InvalidPersistedDurabilityState,
        corruptDurabilityField: "lane_stalled_since",
      });
      return;
    }
    const window = laneStallWindow({
      stalledSinceMs: stallOrigin.stalledSinceMs,
      nowMs,
    });
    if (window.expired) {
      await this.quarantinePart({
        source,
        sourceKey,
        part: entry.part,
        attemptCount: entry.attemptCount,
        permanentAttemptCount: entry.permanentAttemptCount,
        ackReason: error,
        terminalCause:
          AgentComponentInvocationSyncLocalError.EnvironmentalStallExhausted,
        corruptDurabilityField: null,
      });
      return;
    }
    const delayMs = laneStallDelayMs({
      stalledSinceMs: window.startedAtMs,
      nowMs,
      retryAfterMs,
    });
    await source.recordInvocationSyncRetry(sourceKey, entry.part, {
      attemptCount: entry.attemptCount,
      permanentAttemptCount: entry.permanentAttemptCount,
      nextAttemptAt: new Date(nowMs + delayMs).toISOString(),
      error,
      laneStalledSince: new Date(window.startedAtMs).toISOString(),
    });
  }

  private schedule(): void {
    if (!(this.started && this.options.isReady())) {
      return;
    }
    this.timer = setTimeout(() => this.refresh(), SYNC_INTERVAL_MS);
    this.timer.unref();
  }

  private clearTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }
  private async reportMissingParents(
    missingParents: AgentComponentInvocationSyncOutboxEntry[],
    computeTargetId: string,
    source: AgentComponentInvocationSyncSource
  ): Promise<void> {
    if (missingParents.length > 0 && this.canStillSend(computeTargetId)) {
      try {
        await this.options.onSessionMissingParts?.(
          missingParents,
          computeTargetId,
          source,
          () => this.canStillSend(computeTargetId)
        );
      } catch {
        this.options.log?.(
          "missing-parent diagnostic reporting failed; sync retry state was already recorded"
        );
      }
    }
  }
}

export function resolveAgentComponentInvocationSyncSource(
  source: AgentSessionSyncSource | null
): AgentComponentInvocationSyncSource | null {
  if (
    !(
      source?.prepareInvocationSyncTarget &&
      source.loadReadyInvocationSyncParts &&
      source.recoverInvocationSyncDeadLetters &&
      source.recordInvocationSyncRetry &&
      source.clearAcknowledgedInvocationSyncPart &&
      source.deadLetterInvocationSyncPart
    )
  ) {
    return null;
  }
  return {
    ...(source.loadInvocationSyncParents
      ? {
          loadInvocationSyncParents: (
            sourceKey: string,
            sessionIds: string[]
          ) =>
            source.loadInvocationSyncParents?.(sourceKey, sessionIds) ??
            Promise.resolve([]),
        }
      : {}),
    prepareInvocationSyncTarget: (
      sourceKey,
      templateSourceKey,
      sessionLimit,
      identity
    ) =>
      source.prepareInvocationSyncTarget?.(
        sourceKey,
        templateSourceKey,
        sessionLimit,
        identity
      ) ?? Promise.resolve(),
    loadReadyInvocationSyncParts: (sourceKey, now, limit) =>
      source.loadReadyInvocationSyncParts?.(sourceKey, now, limit) ??
      Promise.resolve([]),
    recoverInvocationSyncDeadLetters: (sourceKey, now, limit) =>
      source.recoverInvocationSyncDeadLetters?.(sourceKey, now, limit) ??
      Promise.resolve({
        recoveredParts: 0,
        cappedParts: 0,
        quarantinedParts: 0,
      }),
    recordInvocationSyncRetry: (sourceKey, part, retry) =>
      source.recordInvocationSyncRetry?.(sourceKey, part, retry) ??
      Promise.resolve(),
    clearAcknowledgedInvocationSyncPart: (sourceKey, ack) =>
      source.clearAcknowledgedInvocationSyncPart?.(sourceKey, ack) ??
      Promise.resolve(false),
    deadLetterInvocationSyncPart: (sourceKey, part, deadLetter) =>
      source.deadLetterInvocationSyncPart?.(sourceKey, part, deadLetter) ??
      Promise.resolve(false),
  };
}
