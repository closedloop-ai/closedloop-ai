import type { QuarantinedStageCounts } from "../../../shared/ingest-quarantine-contract.js";
import {
  createPendingByteLedger,
  type PendingByteLedger,
} from "./ingest-pending-bytes.js";

const INGEST_LOG_MIN_SOURCES = 50;
const INGEST_LOG_INTERVAL_MS = 10_000;
const INGEST_STALL_WARN_MS = 60_000;
const INGEST_STALL_CHECK_MS = 15_000;
const SLOW_LAUNCH_HINT = "; first launch can take a while";

export type IngestProgressSnapshot = {
  byHarness: { harness: string; total: number; processed: number }[];
  total: number;
  processed: number;
  preparing: boolean;
  drained: boolean;
  /**
   * ISS-14953: some pass ENDED leaving source files that never landed. Distinct
   * from `drained: false`, which also covers a running pass and a machine where
   * no pass ever began. Omitted when no ended pass left anything.
   */
  hasOutstandingSources?: true;
};

export type IngestProgressClock = {
  now(): number;
  schedule(callback: () => void, intervalMs: number): () => void;
};

const MAX_CONSECUTIVE_ABANDON_REDRIVES = 3;

export class IngestProgressTracker {
  private readonly progress = new Map<
    string,
    { total: number; processed: number }
  >();
  private readonly processedSinceResume = new Map<string, number>();
  private readonly firstPassDone = new Set<string>();
  private readonly startedAt = new Map<string, number>();
  private readonly progressLoggedAt = new Map<string, number>();
  private readonly announcedTotal = new Map<string, number>();
  private readonly lastAdvancedAt = new Map<string, number>();
  private readonly lastSourceCompletedAt = new Map<string, number>();
  private readonly stallLoggedAt = new Map<string, number>();
  private cancelStallWatch: (() => void) | null = null;
  private readonly suspended = new Set<string>();
  private readonly preparing = new Set<string>();
  private readonly preparingStartedAt = new Map<string, number>();
  private readonly preparingStallLoggedAt = new Map<string, number>();
  private readonly unfinished = new Map<string, number>();
  private readonly consecutiveAbandons = new Map<string, number>();
  private readonly pendingBytes: PendingByteLedger = createPendingByteLedger();

  private readonly log: (message: string) => void;
  private readonly clock: IngestProgressClock;

  constructor(
    log: (message: string) => void,
    clock: IngestProgressClock = defaultIngestProgressClock
  ) {
    this.log = log;
    this.clock = clock;
  }

  snapshot(): IngestProgressSnapshot {
    const byHarness = [...this.progress.entries()]
      .filter(([, entry]) => entry.total > 0)
      .map(([harness, entry]) => ({
        harness,
        total: entry.total,
        processed: Math.min(entry.processed, entry.total),
      }));
    return {
      byHarness,
      total: byHarness.reduce((sum, h) => sum + h.total, 0),
      processed: byHarness.reduce((sum, h) => sum + h.processed, 0),
      preparing: this.preparing.size > 0,
      drained: this.isDrained(),
      ...([...this.unfinished.values()].some((shortfall) => shortfall > 0)
        ? { hasOutstandingSources: true as const }
        : {}),
    };
  }

  reportHarnessProgress(): IngestHarnessProgressReport[] {
    const now = this.clock.now();
    const harnesses = new Set([
      ...this.progress.keys(),
      ...this.unfinished.keys(),
      ...this.preparing,
    ]);
    return [...harnesses].map((harness) => {
      const remaining = this.remainingSources(harness);
      return {
        harness,
        notAdvancing:
          this.isNotAdvancing(harness, now) || this.isScanFrozen(harness, now),
        ...(remaining === undefined ? {} : { remaining }),
      };
    });
  }

  remainingPendingBytes(harnesses: readonly string[]): number | null {
    return this.pendingBytes.remaining(harnesses, this.preparing);
  }

  hasAdvancingPass(withinMs: number): boolean {
    const now = this.clock.now();
    let sawRunningPass = false;
    for (const key of this.startedAt.keys()) {
      if (this.suspended.has(key)) {
        continue;
      }
      sawRunningPass = true;
      const completedAt = this.lastSourceCompletedAt.get(key);
      if (completedAt === undefined || now - completedAt >= withinMs) {
        return false;
      }
    }
    return sawRunningPass;
  }

  private isDrained(): boolean {
    if (this.preparing.size > 0 || this.startedAt.size > 0) {
      return false;
    }
    if (this.progress.size === 0) {
      return false;
    }
    for (const shortfall of this.unfinished.values()) {
      if (shortfall > 0) {
        return false;
      }
    }
    return true;
  }

  hasEntry(key: string): boolean {
    return this.progress.has(key);
  }

  markPreparing(key: string): void {
    if (this.preparing.has(key)) {
      return;
    }
    this.preparing.add(key);
    this.preparingStartedAt.set(key, this.clock.now());
    this.log(`session backfill [${key}]: preparing — scanning source files`);
    this.armStallWatch();
  }

  clearPreparing(key: string): void {
    this.preparing.delete(key);
    this.preparingStartedAt.delete(key);
    this.preparingStallLoggedAt.delete(key);
    this.disarmStallWatchWhenIdle();
  }

  isFirstPassPending(key: string): boolean {
    return !this.firstPassDone.has(key);
  }

  beginPass(
    key: string,
    total: number,
    pendingBytes: number | null = null
  ): void {
    const entry = this.progress.get(key);
    const previousTotal = entry?.total ?? total;
    const expectedRemaining = entry
      ? Math.max(0, entry.total - entry.processed)
      : total;
    let current: { total: number; processed: number };
    if (entry) {
      if (total > expectedRemaining) {
        entry.total += total - expectedRemaining;
      } else if (total < expectedRemaining) {
        entry.processed += expectedRemaining - total;
      }
      current = entry;
    } else {
      current = { total, processed: 0 };
      this.progress.set(key, current);
    }
    this.processedSinceResume.set(key, 0);
    this.pendingBytes.begin(key, pendingBytes);
    const now = this.clock.now();
    this.suspended.delete(key);
    this.lastAdvancedAt.set(key, now);
    this.stallLoggedAt.delete(key);
    this.armStallWatch();
    const initiallyAnnounced = this.announcedTotal.get(key);
    if (initiallyAnnounced === undefined) {
      this.startedAt.set(key, now);
      this.progressLoggedAt.set(key, now);
      this.announcedTotal.set(key, total);
      const hint = total >= INGEST_LOG_MIN_SOURCES ? SLOW_LAUNCH_HINT : "";
      this.log(
        `session backfill [${key}]: importing ${total} source file(s)${hint}`
      );
      return;
    }
    if (total === expectedRemaining) {
      return;
    }
    const hint =
      current.total >= INGEST_LOG_MIN_SOURCES &&
      previousTotal < INGEST_LOG_MIN_SOURCES
        ? SLOW_LAUNCH_HINT
        : "";
    if (total > expectedRemaining) {
      const discovered = total - expectedRemaining;
      this.log(
        `session backfill [${key}]: resuming with ${total} source file(s) still pending; ${discovered} newly discovered (${current.processed}/${current.total} complete)${hint}`
      );
      return;
    }
    const completedWhileYielded = expectedRemaining - total;
    this.log(
      `session backfill [${key}]: resuming with ${total} source file(s) still pending; ${completedWhileYielded} completed while yielded (${current.processed}/${current.total} complete)${hint}`
    );
  }

  advance(
    key: string,
    parseMsTotal: number,
    importMsTotal: number,
    durable = true,
    sourceBytes = 0
  ): void {
    const entry = this.progress.get(key);
    if (!entry) {
      return;
    }
    if (durable) {
      entry.processed += 1;
      this.pendingBytes.consume(key, sourceBytes);
    }
    if (!this.startedAt.has(key)) {
      return;
    }
    const sinceResume = (this.processedSinceResume.get(key) ?? 0) + 1;
    this.processedSinceResume.set(key, sinceResume);
    const now = this.clock.now();
    this.suspended.delete(key);
    this.lastAdvancedAt.set(key, now);
    this.lastSourceCompletedAt.set(key, now);
    this.stallLoggedAt.delete(key);
    const lastLoggedAt = this.progressLoggedAt.get(key) ?? 0;
    if (now - lastLoggedAt < INGEST_LOG_INTERVAL_MS) {
      return;
    }
    this.progressLoggedAt.set(key, now);
    const parseAvgMs = Math.round(parseMsTotal / sinceResume);
    const importAvgMs = Math.round(importMsTotal / sinceResume);
    this.log(
      `session backfill [${key}]: ${entry.processed}/${entry.total} source file(s) (avg over ${sinceResume} attempt(s) since resume: parse ${parseAvgMs}ms, import ${importAvgMs}ms)`
    );
  }

  noteSuspended(key: string): void {
    if (!this.startedAt.has(key)) {
      return;
    }
    this.suspended.add(key);
    this.stallLoggedAt.delete(key);
  }

  noteResumed(key: string): void {
    if (!this.suspended.delete(key)) {
      return;
    }
    this.lastAdvancedAt.set(key, this.clock.now());
    this.stallLoggedAt.delete(key);
  }

  settlePass(key: string): void {
    this.consecutiveAbandons.delete(key);
    this.firstPassDone.add(key);
    const entry = this.progress.get(key);
    if (entry) {
      this.unfinished.set(key, Math.max(0, entry.total - entry.processed));
      entry.processed = entry.total;
    }
    const startedAt = this.startedAt.get(key);
    if (startedAt !== undefined) {
      const seconds = Math.max(
        1,
        Math.round((this.clock.now() - startedAt) / 1000)
      );
      const completedTotal = entry?.total ?? this.announcedTotal.get(key) ?? 0;
      const shortfall = this.unfinished.get(key) ?? 0;
      const shortfallNote =
        shortfall > 0
          ? `; ${shortfall} left unfinished, for a later pass to retry`
          : "";
      this.log(
        `session backfill [${key}] first pass complete: ${completedTotal} source file(s) in ${seconds}s${shortfallNote}`
      );
    }
    this.forgetPass(key);
    this.disarmStallWatchWhenIdle();
  }

  abandonPass(key: string, reason: string): boolean {
    this.clearPreparing(key);
    const abandons = (this.consecutiveAbandons.get(key) ?? 0) + 1;
    this.consecutiveAbandons.set(key, abandons);
    const redriveBudgeted = abandons <= MAX_CONSECUTIVE_ABANDON_REDRIVES;
    if (!redriveBudgeted) {
      this.log(
        `session backfill [${key}] re-drive budget exhausted after ${abandons} consecutive abandoned pass(es); leaving the rest to the next launch`
      );
    }
    if (!this.startedAt.has(key)) {
      return redriveBudgeted;
    }
    const entry = this.progress.get(key);
    this.unfinished.set(
      key,
      Math.max(1, (entry?.total ?? 0) - (entry?.processed ?? 0))
    );
    this.log(
      `session backfill [${key}] abandoned at ${entry?.processed ?? 0}/${entry?.total ?? 0} source file(s): ${reason}`
    );
    this.progress.delete(key);
    this.forgetPass(key);
    this.disarmStallWatchWhenIdle();
    return redriveBudgeted;
  }

  checkStalls(): void {
    const now = this.clock.now();
    for (const [key, scanStartedAt] of this.preparingStartedAt) {
      if (!this.isScanFrozen(key, now)) {
        continue;
      }
      if (
        !this.shouldReport(
          now,
          scanStartedAt,
          this.preparingStallLoggedAt.get(key)
        )
      ) {
        continue;
      }
      this.preparingStallLoggedAt.set(key, now);
      this.log(
        `session backfill [${key}] NOT ADVANCING: the source scan has not finished after ${Math.round((now - scanStartedAt) / 1000)}s`
      );
    }
    for (const [key, startedAt] of this.startedAt) {
      if (!this.isNotAdvancing(key, now)) {
        continue;
      }
      const lastAdvancedAt = this.lastAdvancedAt.get(key) ?? startedAt;
      if (
        !this.shouldReport(now, lastAdvancedAt, this.stallLoggedAt.get(key))
      ) {
        continue;
      }
      this.stallLoggedAt.set(key, now);
      const entry = this.progress.get(key);
      const stalledSeconds = Math.round((now - lastAdvancedAt) / 1000);
      const elapsedSeconds = Math.round((now - startedAt) / 1000);
      this.log(
        `session backfill [${key}] NOT ADVANCING: no source completed in the last ${stalledSeconds}s at ${entry?.processed ?? 0}/${entry?.total ?? 0} source file(s) (elapsed ${elapsedSeconds}s; the current source may still be inside its bounded parse/import window)`
      );
    }
  }

  resetForStop(): void {
    for (const key of this.harnessesWithOutstandingWork()) {
      this.firstPassDone.delete(key);
    }
    this.suspended.clear();
    this.preparing.clear();
    this.preparingStartedAt.clear();
    this.preparingStallLoggedAt.clear();
    this.startedAt.clear();
    this.progressLoggedAt.clear();
    this.announcedTotal.clear();
    this.lastAdvancedAt.clear();
    this.lastSourceCompletedAt.clear();
    this.stallLoggedAt.clear();
    this.progress.clear();
    this.processedSinceResume.clear();
    this.unfinished.clear();
    this.consecutiveAbandons.clear();
    this.pendingBytes.clear();
    this.disarmStallWatch();
  }

  private remainingSources(key: string): number | undefined {
    const entry = this.progress.get(key);
    if (entry && this.startedAt.has(key)) {
      return Math.max(0, entry.total - entry.processed);
    }
    const shortfall = this.unfinished.get(key);
    if (shortfall !== undefined) {
      return shortfall;
    }
    return entry ? Math.max(0, entry.total - entry.processed) : undefined;
  }

  private harnessesWithOutstandingWork(): string[] {
    const keys = new Set([...this.progress.keys(), ...this.unfinished.keys()]);
    return [...keys].filter((key) => (this.remainingSources(key) ?? 0) > 0);
  }

  private isNotAdvancing(key: string, now: number): boolean {
    if (this.suspended.has(key)) {
      return false;
    }
    const sinceAdvance = this.msSinceAdvance(key, now);
    return sinceAdvance !== undefined && sinceAdvance >= INGEST_STALL_WARN_MS;
  }

  private msSinceAdvance(key: string, now: number): number | undefined {
    const startedAt = this.startedAt.get(key);
    if (startedAt === undefined) {
      return undefined;
    }
    return now - (this.lastAdvancedAt.get(key) ?? startedAt);
  }

  private isScanFrozen(key: string, now: number): boolean {
    const scanStartedAt = this.preparingStartedAt.get(key);
    if (scanStartedAt === undefined) {
      return false;
    }
    return now - scanStartedAt >= INGEST_STALL_WARN_MS;
  }

  private shouldReport(
    now: number,
    since: number,
    lastLoggedAt: number | undefined
  ): boolean {
    if (now - since < INGEST_STALL_WARN_MS) {
      return false;
    }
    return (
      lastLoggedAt === undefined || now - lastLoggedAt >= INGEST_STALL_WARN_MS
    );
  }

  private forgetPass(key: string): void {
    this.startedAt.delete(key);
    this.progressLoggedAt.delete(key);
    this.announcedTotal.delete(key);
    this.lastAdvancedAt.delete(key);
    this.lastSourceCompletedAt.delete(key);
    this.stallLoggedAt.delete(key);
    this.suspended.delete(key);
    this.processedSinceResume.delete(key);
  }

  private armStallWatch(): void {
    if (this.cancelStallWatch) {
      return;
    }
    this.cancelStallWatch = this.clock.schedule(
      () => this.checkStalls(),
      INGEST_STALL_CHECK_MS
    );
  }

  private disarmStallWatchWhenIdle(): void {
    if (this.startedAt.size === 0 && this.preparing.size === 0) {
      this.disarmStallWatch();
    }
  }

  private disarmStallWatch(): void {
    this.cancelStallWatch?.();
    this.cancelStallWatch = null;
  }
}

const defaultIngestProgressClock: IngestProgressClock = {
  now: () => Date.now(),
  schedule: (callback, intervalMs) => {
    const handle = setInterval(callback, intervalMs);
    handle.unref?.();
    return () => clearInterval(handle);
  },
};

export type IngestHarnessProgressReport = {
  harness: string;
  remaining?: number;
  notAdvancing: boolean;
};

export type IngestProgressReport = IngestProgressSnapshot & {
  importParked: boolean;
  complete: boolean;
  timedOut: boolean;
  retriesExhausted: boolean;
  quarantinedCount: number;
  quarantinedByStage: QuarantinedStageCounts;
};

export function composeIngestProgressReport(input: {
  snapshot: IngestProgressSnapshot;
  importParked: boolean;
  bootComplete: boolean;
  bootTimedOut: boolean;
  bootRetriesExhausted: boolean;
  /**
   * ISS-4444 / ISS-6115: how many transcripts have been QUARANTINED (their parse
   * wedged or their import exceeded its bound repeatedly, so they are no longer
   * retried). The boot import still COMPLETES with these skipped — this count
   * lets the UI honestly surface "N sessions couldn't be imported" instead of
   * silently under-counting.
   */
  quarantinedCount: number;
  quarantinedByStage: QuarantinedStageCounts;
}): IngestProgressReport {
  return {
    ...input.snapshot,
    importParked: input.importParked,
    complete: input.bootComplete,
    timedOut: input.bootTimedOut,
    retriesExhausted: input.bootRetriesExhausted,
    quarantinedCount: input.quarantinedCount,
    quarantinedByStage: input.quarantinedByStage,
  };
}
