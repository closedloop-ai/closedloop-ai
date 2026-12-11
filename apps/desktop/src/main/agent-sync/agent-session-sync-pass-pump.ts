import type { GatewayLogger } from "../logging/gateway-logger.js";
import {
  formatSyncPassTrace,
  isSlowSyncPass,
  SyncPassOutcome,
  type SyncPassTraceSample,
  SyncPassTrigger,
} from "./agent-session-sync-pass-trace.js";

export type SyncPassTriggerRecord = {
  reason: SyncPassTrigger;
  firedAtMs: number;
};

export class SyncPassRun {
  private readonly admittedAtMs = Date.now();
  private startedAtMs: number | null = null;
  private outcome: SyncPassOutcome = SyncPassOutcome.Abandoned;

  private readonly trigger: SyncPassTriggerRecord;
  private readonly log: GatewayLogger;
  private readonly tag: string;

  constructor(trigger: SyncPassTriggerRecord, log: GatewayLogger, tag: string) {
    this.trigger = trigger;
    this.log = log;
    this.tag = tag;
  }

  noteStarted(): void {
    this.startedAtMs = Date.now();
    this.outcome = SyncPassOutcome.Idle;
  }

  noteOutcome(outcome: SyncPassOutcome): void {
    this.outcome = outcome;
  }

  finish(): void {
    const sample: SyncPassTraceSample = {
      trigger: this.trigger.reason,
      firedAtMs: this.trigger.firedAtMs,
      admittedAtMs: this.admittedAtMs,
      startedAtMs: this.startedAtMs,
      completedAtMs: Date.now(),
      outcome: this.outcome,
    };
    const line = formatSyncPassTrace(sample);
    if (
      this.outcome === SyncPassOutcome.Sent ||
      this.outcome === SyncPassOutcome.Failed ||
      isSlowSyncPass(sample)
    ) {
      this.log.info(this.tag, line);
      return;
    }
    this.log.debug(this.tag, line);
  }
}

export class SyncPassPump {
  private requestedWhileRunning = false;
  private pending: SyncPassTriggerRecord | null = null;
  private admittedCount = 0;

  private readonly log: GatewayLogger;
  private readonly tag: string;

  constructor(log: GatewayLogger, tag: string) {
    this.log = log;
    this.tag = tag;
  }

  markTrigger(reason: SyncPassTrigger): void {
    if (this.pending === null) {
      this.pending = { reason, firedAtMs: Date.now() };
    }
  }

  requestWhileRunning(): void {
    this.requestedWhileRunning = true;
  }

  admit(): SyncPassRun {
    const trigger = this.pending ?? {
      reason: SyncPassTrigger.Poll,
      firedAtMs: Date.now(),
    };
    this.pending = null;
    this.requestedWhileRunning = false;
    this.admittedCount += 1;
    return new SyncPassRun(trigger, this.log, this.tag);
  }

  passesAdmitted(): number {
    return this.admittedCount;
  }

  takeFollowUp(): boolean {
    if (!this.requestedWhileRunning) {
      return false;
    }
    this.requestedWhileRunning = false;
    return true;
  }

  reset(): void {
    this.requestedWhileRunning = false;
    this.pending = null;
  }
}
