import {
  type DesktopClaudeCodeDropCounterInput,
  type DesktopClaudeCodeSessionTelemetryInput,
  DesktopClaudeCodeTelemetrySyncAckReason,
} from "@repo/api/src/types/desktop-claude-code-telemetry-sync";
import {
  type DesktopClaudeCodeTelemetryClientResult,
  DesktopClaudeCodeTelemetryClientResultKind,
} from "../dashboard/desktop-claude-code-telemetry-client.js";
import { boundClaudeCodeTelemetryPayload } from "../otel/claude-code-telemetry-payload-bound.js";
import type { ClaudeCodeDropCounterSnapshot } from "../otel/claude-code-telemetry-rollup.js";
import {
  type DesktopAccountAdmission,
  isSameDesktopAccountAdmission,
} from "../session/desktop-account-admission.js";

const SYNC_INTERVAL_MS = 15_000;
const SESSION_PAGE_LIMIT = 5;
const MAX_PERMANENT_ATTEMPTS = 3;
const MAX_SESSION_ABSENT_ATTEMPTS = 20;
const MAX_CONSECUTIVE_LANE_RETRIES_AT_HEAD = 3;
const COUNTERS_ONLY_RETRY_COOLDOWN_MS = 5 * 60 * 1000;

export const CLAUDE_CODE_TELEMETRY_SYNC_SOURCE_KEY = "claude_code_telemetry";

export function buildClaudeCodeTelemetrySyncSourceKey(
  computeTargetId: string
): string {
  return `${CLAUDE_CODE_TELEMETRY_SYNC_SOURCE_KEY}:${computeTargetId}`;
}

export type ClaudeCodeTelemetryPendingSession = {
  sessionId: string;
  session: DesktopClaudeCodeSessionTelemetryInput;
  observedTo: string;
  attributionDigest: string | null;
};

export type ClaudeCodeTelemetrySyncStore = {
  loadPendingSessions(
    sourceKey: string,
    limit: number
  ): Promise<ClaudeCodeTelemetryPendingSession[]>;
  loadDropCounters(): Promise<ClaudeCodeDropCounterSnapshot>;
  markDropCountersDelivered(
    counters: readonly DesktopClaudeCodeDropCounterInput[]
  ): Promise<void>;
  recordDelivered(
    sourceKey: string,
    sessionId: string,
    observedTo: string,
    attributionDigest: string | null
  ): Promise<void>;
  recordRejection(sourceKey: string, sessionId: string): Promise<number>;
  recordSessionAbsent(sourceKey: string, sessionId: string): Promise<number>;
  recordAbandoned(
    sourceKey: string,
    sessionId: string,
    observedTo: string,
    reason: string
  ): Promise<void>;
};

export const ClaudeCodeTelemetrySyncLocalError = {
  PayloadRejected: "payload_rejected",
  SessionAbsent: "session_absent",
} as const;
export type ClaudeCodeTelemetrySyncLocalError =
  (typeof ClaudeCodeTelemetrySyncLocalError)[keyof typeof ClaudeCodeTelemetrySyncLocalError];

export type ClaudeCodeTelemetrySyncServiceOptions = {
  store: () => ClaudeCodeTelemetrySyncStore | null;
  isReady: () => boolean;
  getAccountAdmission?: () => DesktopAccountAdmission | null;
  getComputeTargetId: () => string | null;
  sendSession: (
    input: {
      session?: DesktopClaudeCodeSessionTelemetryInput;
      dropCounters: readonly DesktopClaudeCodeDropCounterInput[];
    },
    canStillSend?: () => boolean
  ) => Promise<DesktopClaudeCodeTelemetryClientResult>;
  now?: () => number;
  log: (message: string) => void;
  intervalMs?: number;
  sessionPageLimit?: number;
};

export class ClaudeCodeTelemetrySyncService {
  private timer: NodeJS.Timeout | null = null;
  private tick: Promise<void> | null = null;
  private readonly laneRetriesAtHead = new Map<string, number>();
  private countersOnlyRetryAfter = 0;
  private readonly options: ClaudeCodeTelemetrySyncServiceOptions;

  constructor(options: ClaudeCodeTelemetrySyncServiceOptions) {
    this.options = options;
  }

  start(): void {
    if (this.timer) {
      return;
    }
    const interval = this.options.intervalMs ?? SYNC_INTERVAL_MS;
    this.timer = setInterval(() => this.kick(), interval);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  refresh(): void {
    // biome-ignore lint/complexity/noVoid: refresh keeps its existing ignored completion contract.
    void this.kick();
  }

  private kick(): Promise<void> {
    if (this.tick) {
      return this.tick;
    }
    this.tick = this.syncOnce().finally(() => {
      this.tick = null;
    });
    return this.tick;
  }

  async syncOnce(): Promise<void> {
    const store = this.options.store();
    const computeTargetId = this.options.getComputeTargetId();
    const admission = this.options.getAccountAdmission?.() ?? null;
    if (
      !(store && computeTargetId && this.options.isReady()) ||
      (this.options.getAccountAdmission && !admission)
    ) {
      return;
    }
    const canStillSend = () =>
      this.options.isReady() &&
      this.options.getComputeTargetId() === computeTargetId &&
      (!this.options.getAccountAdmission ||
        isSameDesktopAccountAdmission(
          admission,
          this.options.getAccountAdmission()
        ));
    try {
      await this.drain(store, computeTargetId, canStillSend);
    } catch (error) {
      this.options.log(
        `tick failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  private async drain(
    store: ClaudeCodeTelemetrySyncStore,
    computeTargetId: string,
    canStillSend: () => boolean
  ): Promise<void> {
    const sourceKey = buildClaudeCodeTelemetrySyncSourceKey(computeTargetId);
    const limit = this.options.sessionPageLimit ?? SESSION_PAGE_LIMIT;
    const pending = await store.loadPendingSessions(sourceKey, limit);
    if (!canStillSend()) {
      return;
    }
    const counters = await store.loadDropCounters();
    if (!canStillSend()) {
      return;
    }
    if (pending.length === 0) {
      await this.deliverDropCountersOnly(store, counters, canStillSend);
      return;
    }
    const dropCounters = counters.counters;
    this.pruneLaneRetries(pending);
    for (const entry of pending) {
      if (!canStillSend()) {
        return;
      }
      const outcome = await this.deliver(
        store,
        sourceKey,
        entry,
        dropCounters,
        canStillSend
      );
      if (outcome === LaneOutcome.Stop) {
        return;
      }
    }
  }

  private async deliverDropCountersOnly(
    store: ClaudeCodeTelemetrySyncStore,
    counters: ClaudeCodeDropCounterSnapshot,
    canStillSend: () => boolean
  ): Promise<void> {
    if (!counters.undelivered || counters.counters.length === 0) {
      return;
    }
    const now = this.options.now ?? Date.now;
    if (now() < this.countersOnlyRetryAfter) {
      return;
    }
    if (!canStillSend()) {
      return;
    }
    const result = await this.options.sendSession(
      {
        dropCounters: counters.counters,
      },
      canStillSend
    );
    if (
      !canStillSend() ||
      result.kind === DesktopClaudeCodeTelemetryClientResultKind.Deferred
    ) {
      return;
    }
    if (
      result.kind === DesktopClaudeCodeTelemetryClientResultKind.Ack &&
      result.ack.accepted
    ) {
      this.countersOnlyRetryAfter = 0;
      await store.markDropCountersDelivered(counters.counters);
      return;
    }
    this.countersOnlyRetryAfter = now() + COUNTERS_ONLY_RETRY_COOLDOWN_MS;
    this.options.log(
      `claude code telemetry drop-counter delivery deferred (${result.kind}${
        "status" in result && result.status ? ` ${result.status}` : ""
      })`
    );
  }

  private pruneLaneRetries(
    pending: readonly ClaudeCodeTelemetryPendingSession[]
  ): void {
    const live = new Set(pending.map((entry) => entry.sessionId));
    for (const sessionId of this.laneRetriesAtHead.keys()) {
      if (!live.has(sessionId)) {
        this.laneRetriesAtHead.delete(sessionId);
      }
    }
  }

  private async deliver(
    store: ClaudeCodeTelemetrySyncStore,
    sourceKey: string,
    entry: ClaudeCodeTelemetryPendingSession,
    dropCounters: readonly DesktopClaudeCodeDropCounterInput[],
    canStillSend: () => boolean
  ): Promise<LaneOutcome> {
    const result = await this.options.sendSession(
      {
        session: boundClaudeCodeTelemetryPayload({
          session: entry.session,
          dropCounters,
        }),
        dropCounters,
      },
      canStillSend
    );
    if (
      !canStillSend() ||
      result.kind === DesktopClaudeCodeTelemetryClientResultKind.Deferred
    ) {
      return LaneOutcome.Stop;
    }
    if (
      result.kind === DesktopClaudeCodeTelemetryClientResultKind.Unavailable
    ) {
      this.options.log(
        `claude code telemetry sync deferred (${result.kind}${
          result.status ? ` ${result.status}` : ""
        })`
      );
      return LaneOutcome.Stop;
    }
    if (result.kind === DesktopClaudeCodeTelemetryClientResultKind.Retry) {
      const attempts = (this.laneRetriesAtHead.get(entry.sessionId) ?? 0) + 1;
      this.laneRetriesAtHead.set(entry.sessionId, attempts);
      this.options.log(
        `claude code telemetry sync deferred (${result.kind}${
          result.status ? ` ${result.status}` : ""
        }) on ${entry.sessionId}, attempt ${attempts}`
      );
      return attempts >= MAX_CONSECUTIVE_LANE_RETRIES_AT_HEAD
        ? LaneOutcome.Continue
        : LaneOutcome.Stop;
    }
    this.laneRetriesAtHead.delete(entry.sessionId);
    if (
      result.kind === DesktopClaudeCodeTelemetryClientResultKind.Ack &&
      result.ack.reason ===
        DesktopClaudeCodeTelemetrySyncAckReason.SessionNotFound
    ) {
      const deferrals = await store.recordSessionAbsent(
        sourceKey,
        entry.sessionId
      );
      if (deferrals >= MAX_SESSION_ABSENT_ATTEMPTS) {
        await store.recordAbandoned(
          sourceKey,
          entry.sessionId,
          entry.observedTo,
          ClaudeCodeTelemetrySyncLocalError.SessionAbsent
        );
        this.options.log(
          `claude code telemetry sync passed a session the cloud never grew a row for, after ${deferrals} deferrals`
        );
      }
      return LaneOutcome.Continue;
    }
    if (
      result.kind === DesktopClaudeCodeTelemetryClientResultKind.Rejected ||
      !result.ack.accepted
    ) {
      const attempts = await store.recordRejection(sourceKey, entry.sessionId);
      if (attempts >= MAX_PERMANENT_ATTEMPTS) {
        await store.recordAbandoned(
          sourceKey,
          entry.sessionId,
          entry.observedTo,
          ClaudeCodeTelemetrySyncLocalError.PayloadRejected
        );
        this.options.log(
          `claude code telemetry sync passed a session after ${attempts} rejections`
        );
      }
      return LaneOutcome.Continue;
    }
    await store.recordDelivered(
      sourceKey,
      entry.sessionId,
      entry.observedTo,
      entry.attributionDigest
    );
    if (!canStillSend()) {
      return LaneOutcome.Stop;
    }
    await store.markDropCountersDelivered(dropCounters);
    return LaneOutcome.Continue;
  }
}

export type ClaudeCodeTelemetrySyncSource = {
  loadClaudeCodeTelemetryPendingSessions(
    sourceKey: string,
    limit: number
  ): Promise<ClaudeCodeTelemetryPendingSession[]>;
  loadClaudeCodeTelemetryDropCounters(): Promise<ClaudeCodeDropCounterSnapshot>;
  markClaudeCodeTelemetryDropCountersDelivered(
    counters: readonly DesktopClaudeCodeDropCounterInput[]
  ): Promise<void>;
  recordClaudeCodeTelemetryDelivered(
    sourceKey: string,
    sessionId: string,
    observedTo: string,
    attributionDigest: string | null
  ): Promise<void>;
  recordClaudeCodeTelemetryRejection(
    sourceKey: string,
    sessionId: string
  ): Promise<number>;
  recordClaudeCodeTelemetrySessionAbsent(
    sourceKey: string,
    sessionId: string
  ): Promise<number>;
  recordClaudeCodeTelemetryAbandoned(
    sourceKey: string,
    sessionId: string,
    observedTo: string,
    reason: string
  ): Promise<void>;
};

export function resolveClaudeCodeTelemetrySyncStore(
  source: Partial<ClaudeCodeTelemetrySyncSource> | null
): ClaudeCodeTelemetrySyncStore | null {
  if (
    !(
      source?.loadClaudeCodeTelemetryPendingSessions &&
      source.loadClaudeCodeTelemetryDropCounters &&
      source.markClaudeCodeTelemetryDropCountersDelivered &&
      source.recordClaudeCodeTelemetryDelivered &&
      source.recordClaudeCodeTelemetryRejection &&
      source.recordClaudeCodeTelemetrySessionAbsent &&
      source.recordClaudeCodeTelemetryAbandoned
    )
  ) {
    return null;
  }
  const ready = source as ClaudeCodeTelemetrySyncSource;
  return {
    loadPendingSessions: (sourceKey, limit) =>
      ready.loadClaudeCodeTelemetryPendingSessions(sourceKey, limit),
    loadDropCounters: () => ready.loadClaudeCodeTelemetryDropCounters(),
    markDropCountersDelivered: (counters) =>
      ready.markClaudeCodeTelemetryDropCountersDelivered(counters),
    recordDelivered: (sourceKey, sessionId, observedTo, attributionDigest) =>
      ready.recordClaudeCodeTelemetryDelivered(
        sourceKey,
        sessionId,
        observedTo,
        attributionDigest
      ),
    recordRejection: (sourceKey, sessionId) =>
      ready.recordClaudeCodeTelemetryRejection(sourceKey, sessionId),
    recordSessionAbsent: (sourceKey, sessionId) =>
      ready.recordClaudeCodeTelemetrySessionAbsent(sourceKey, sessionId),
    recordAbandoned: (sourceKey, sessionId, observedTo, reason) =>
      ready.recordClaudeCodeTelemetryAbandoned(
        sourceKey,
        sessionId,
        observedTo,
        reason
      ),
  };
}

const LaneOutcome = {
  Continue: "continue",
  Stop: "stop",
} as const;
type LaneOutcome = (typeof LaneOutcome)[keyof typeof LaneOutcome];
