/**
 * @file empty-session-store-announcement.ts
 * @description ISS-14953 — a Desktop whose local store holds no sessions sends
 * ONE empty session batch (operator decision). The server stamps
 * `lastAgentSessionSyncSucceededAt` only when a batch finishes, so without it a
 * machine with nothing to upload never reads as having synced.
 *
 * This is not a queue lane: there is no row to dead-letter, so a failed send is
 * retried on a later pass, paced on the shared ladder. All state is per app run.
 */
import { randomUUID } from "node:crypto";
import { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";
import { exponentialBackoffMs } from "../../shared/exponential-backoff.js";
import type { DesktopIngestProgressReport } from "../../shared/ingest-quarantine-contract.js";
import { buildAgentSessionSyncBatch } from "./agent-session-sync-contract.js";
import type { AgentSessionSyncServiceOptions } from "./agent-session-sync-service-options.js";
import type { AgentSessionSyncSource } from "./agent-session-sync-source.js";

export const EMPTY_STORE_RETRY_BASE_MS = 5000;
export const EMPTY_STORE_RETRY_MAX_MS = 5 * 60_000;
export const MAX_TRACKED_EMPTY_STORE_TARGETS = 16;

/** The facts the boot import has to report before an empty store means empty. */
export type LocalSessionImportReport = Pick<
  DesktopIngestProgressReport,
  "complete" | "preparing" | "quarantinedCount" | "hasOutstandingSources"
>;

/**
 * True only when every harness's boot import finished and left no source file
 * behind. A running, timed-out, exhausted, quarantined or partly failed import
 * can leave the store empty while sessions exist on the machine.
 */
export function isLocalSessionImportSettled(
  report: LocalSessionImportReport
): boolean {
  return (
    report.complete &&
    !report.preparing &&
    report.quarantinedCount === 0 &&
    report.hasOutstandingSources !== true
  );
}

export type EmptySessionStoreAnnouncerOptions = Pick<
  AgentSessionSyncServiceOptions,
  | "getDataSyncLevel"
  | "getSyncComputeTargetId"
  | "isLocalSessionImportSettled"
  | "sendBatch"
>;

export type EmptySessionStorePass = {
  source: AgentSessionSyncSource;
  /** The pass guard: identity, source generation, consent and readiness. */
  isCurrentSourceState: () => boolean;
  noteSent: () => void;
};

export class EmptySessionStoreAnnouncer {
  private readonly targets = new Map<string, TargetState>();
  private readonly readOptions: () => EmptySessionStoreAnnouncerOptions;
  private readonly log: EmptySessionStoreLog;

  constructor(
    readOptions: () => EmptySessionStoreAnnouncerOptions,
    log: EmptySessionStoreLog
  ) {
    this.readOptions = readOptions;
    this.log = log;
  }

  /**
   * Send the empty batch if this target still owes it. A failed store read
   * throws to the pass; a failed send is recorded here.
   */
  async announceIfEmpty(pass: EmptySessionStorePass): Promise<void> {
    const options = this.readOptions();
    const computeTargetId = options.getSyncComputeTargetId?.();
    if (!computeTargetId) {
      return;
    }
    const state = this.stateFor(computeTargetId);
    if (state.done || state.inFlight || Date.now() < state.retryAtMs) {
      return;
    }
    // Asked BEFORE the read, so an import cannot finish between the two and
    // leave an earlier empty read looking final.
    if (!options.isLocalSessionImportSettled?.()) {
      return;
    }
    const rows = await pass.source.listAllSessionCursorRows();
    if (!pass.isCurrentSourceState()) {
      return;
    }
    if (rows.length > 0) {
      // Real batches carry this store. Latched so idle passes stop re-reading it.
      state.done = true;
      return;
    }
    const batch = buildAgentSessionSyncBatch({
      batchId: randomUUID(),
      syncMode: AgentSessionSyncMode.Backfill,
      sessions: [],
      compress: false,
      dataSyncLevel: options.getDataSyncLevel?.(),
    });
    state.inFlight = true;
    pass.noteSent();
    try {
      const ack = await options.sendBatch(batch);
      if (ack.accepted) {
        state.done = true;
        this.log.info("reported an empty local session store to the cloud");
        return;
      }
      this.deferRetry(state, ack.reason, ack.retryAfterMs);
    } catch (error) {
      this.deferRetry(
        state,
        error instanceof Error ? error.message : String(error)
      );
    } finally {
      state.inFlight = false;
    }
  }

  private deferRetry(
    state: TargetState,
    cause: string,
    retryAfterMs = 0
  ): void {
    state.failures += 1;
    const delayMs = Math.max(
      retryAfterMs,
      exponentialBackoffMs(
        state.failures,
        EMPTY_STORE_RETRY_BASE_MS,
        EMPTY_STORE_RETRY_MAX_MS
      )
    );
    state.retryAtMs = Date.now() + delayMs;
    this.log.warn(
      `empty session store report failed (${cause}); retrying after ${delayMs}ms`
    );
  }

  private stateFor(computeTargetId: string): TargetState {
    const existing = this.targets.get(computeTargetId);
    if (existing) {
      return existing;
    }
    if (this.targets.size >= MAX_TRACKED_EMPTY_STORE_TARGETS) {
      const oldest = this.targets.keys().next().value;
      if (oldest !== undefined) {
        this.targets.delete(oldest);
      }
    }
    const created = { done: false, inFlight: false, failures: 0, retryAtMs: 0 };
    this.targets.set(computeTargetId, created);
    return created;
  }
}

type EmptySessionStoreLog = {
  info: (message: string) => void;
  warn: (message: string) => void;
};

type TargetState = {
  done: boolean;
  inFlight: boolean;
  failures: number;
  retryAtMs: number;
};
