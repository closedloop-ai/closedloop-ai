// line to the console, independently of the HTTP intake path (the Vercel log
// drain parsed that line into Datadog facets until 2026-10-21, ISS-12796).

export const TelemetryFlushFailure = {
  Timeout: "timeout",

  ServerError: "server_error",

  ClientError: "client_error",

  TransportError: "transport_error",
} as const;

export type TelemetryFlushFailure =
  (typeof TelemetryFlushFailure)[keyof typeof TelemetryFlushFailure];

export const TelemetryDropReason = {
  QueueFull: "queue_full",

  IntakeRejected: "intake_rejected",

  Unserializable: "unserializable",
} as const;

export type TelemetryDropReason =
  (typeof TelemetryDropReason)[keyof typeof TelemetryDropReason];

export const TELEMETRY_DROPPED_CATEGORY = "telemetry.dropped";

export const MAX_BUFFER_ENTRIES = 10_000;

export const MAX_CONFIGURABLE_BUFFER_ENTRIES = 100_000;

export function resolveMaxBufferEntries(): number {
  const raw = process.env.DD_LOG_BUFFER_MAX_ENTRIES?.trim();
  if (!raw) {
    return MAX_BUFFER_ENTRIES;
  }

  const configured = Number(raw);
  if (
    Number.isInteger(configured) &&
    configured >= 1 &&
    configured <= MAX_CONFIGURABLE_BUFFER_ENTRIES
  ) {
    return configured;
  }
  return MAX_BUFFER_ENTRIES;
}

export const DROP_REPORT_INTERVAL_MS = 5000;

export const TELEMETRY_UNDELIVERED_CATEGORY = "telemetry.undelivered";

export type TelemetryDropStats = {
  cumulativeDropped: number;
  byReason: Record<TelemetryDropReason, number>;
  bufferLength: number;
  lastFlushFailure?: TelemetryFlushFailure;

  cumulativeAbandonedCycles: number;
};

export class DatadogIntakeError extends Error {
  readonly failure: TelemetryFlushFailure;
  readonly httpStatus: number;

  constructor(failure: TelemetryFlushFailure, httpStatus: number) {
    super(`Datadog responded with ${httpStatus}`);
    this.name = "DatadogIntakeError";
    this.failure = failure;
    this.httpStatus = httpStatus;
  }
}

type PendingDropGroup = {
  reason: TelemetryDropReason;
  httpStatus: number | undefined;
  cause: TelemetryFlushFailure | undefined;
  count: number;
};

function emptyTally(): Record<TelemetryDropReason, number> {
  return {
    [TelemetryDropReason.QueueFull]: 0,
    [TelemetryDropReason.IntakeRejected]: 0,
    [TelemetryDropReason.Unserializable]: 0,
  };
}

export class BoundedLogBuffer<T> {
  private readonly slots: (T | undefined)[];
  private readonly capacity: number;
  private readonly reportIntervalMs: number;
  private readonly tally = emptyTally();

  private readonly pending = new Map<string, PendingDropGroup>();
  private head = 0;
  private size = 0;
  private slotWriteCount = 0;
  private droppedTotal = 0;
  private abandonedCycles = 0;
  private lastReportAtMs: number | undefined;

  private lastUndeliveredReportAtMs: number | undefined;
  private lastFailure: TelemetryFlushFailure | undefined;

  constructor(
    maxEntries: number = MAX_BUFFER_ENTRIES,
    reportIntervalMs: number = DROP_REPORT_INTERVAL_MS
  ) {
    this.capacity = clampCapacity(maxEntries);
    this.slots = new Array<T | undefined>(this.capacity);
    this.reportIntervalMs = Math.max(0, reportIntervalMs);
  }

  get length(): number {
    return this.size;
  }

  get slotWrites(): number {
    return this.slotWriteCount;
  }

  peek(): readonly T[] {
    const ordered: T[] = [];
    for (let offset = 0; offset < this.size; offset++) {
      ordered.push(this.slots[this.indexAt(offset)] as T);
    }
    return ordered;
  }

  push(entry: T): void {
    const shed = this.size === this.capacity ? this.evictOldest(1) : 0;
    this.writeAt(this.size, entry);
    this.size++;
    this.countDrop(
      TelemetryDropReason.QueueFull,
      shed,
      undefined,
      this.lastFailure
    );
  }

  returnBatch(batch: readonly T[]): void {
    const overflow = Math.max(0, this.size + batch.length - this.capacity);

    const shed = Math.min(overflow, batch.length);
    const kept = shed > 0 ? batch.slice(shed) : batch;
    if (kept.length > 0) {
      this.head = (this.head - kept.length + this.capacity) % this.capacity;
      this.size += kept.length;
      for (let offset = 0; offset < kept.length; offset++) {
        this.writeAt(offset, kept[offset]);
      }
    }
    this.countDrop(
      TelemetryDropReason.QueueFull,
      shed,
      undefined,
      this.lastFailure
    );
  }

  takeBatch(max: number): T[] {
    const count = Math.min(this.size, Math.max(1, Math.floor(max)));
    const batch: T[] = [];
    for (let offset = 0; offset < count; offset++) {
      const index = this.indexAt(offset);
      batch.push(this.slots[index] as T);

      this.slots[index] = undefined;
      this.slotWriteCount++;
    }
    this.head = this.indexAt(count);
    this.size -= count;
    return batch;
  }

  noteFlushFailure(failure: TelemetryFlushFailure): void {
    this.lastFailure = failure;
  }

  noteFlushSuccess(): void {
    this.lastFailure = undefined;
  }

  recordRejected(count: number, httpStatus: number): void {
    this.countDrop(
      TelemetryDropReason.IntakeRejected,
      count,
      httpStatus,
      this.lastFailure
    );
  }

  recordUnserializable(count: number): void {
    this.countDrop(
      TelemetryDropReason.Unserializable,
      count,
      undefined,
      undefined
    );
  }

  noteCycleAbandoned(): void {
    if (this.size === 0) {
      return;
    }
    this.abandonedCycles++;
    this.reportUndelivered();
  }

  stats(): TelemetryDropStats {
    return {
      cumulativeDropped: this.droppedTotal,
      byReason: { ...this.tally },
      bufferLength: this.size,
      lastFlushFailure: this.lastFailure,
      cumulativeAbandonedCycles: this.abandonedCycles,
    };
  }

  reportPending(): void {
    if (this.pending.size === 0 || !this.shouldReport()) {
      return;
    }
    this.emitPending();
  }

  reportFinal(): void {
    if (this.pending.size === 0) {
      return;
    }
    this.lastReportAtMs = Date.now();
    this.emitPending();
  }

  private indexAt(offset: number): number {
    return (this.head + offset) % this.capacity;
  }

  private writeAt(offset: number, entry: T): void {
    this.slots[this.indexAt(offset)] = entry;
    this.slotWriteCount++;
  }

  private evictOldest(count: number): number {
    const evicted = Math.min(count, this.size);
    for (let offset = 0; offset < evicted; offset++) {
      this.slots[this.indexAt(offset)] = undefined;
      this.slotWriteCount++;
    }
    this.head = this.indexAt(evicted);
    this.size -= evicted;
    return evicted;
  }

  private countDrop(
    reason: TelemetryDropReason,
    count: number,
    httpStatus: number | undefined,
    cause: TelemetryFlushFailure | undefined
  ): void {
    if (count <= 0) {
      return;
    }
    this.tally[reason] += count;
    this.droppedTotal += count;
    const key = `${reason}|${httpStatus ?? ""}|${cause ?? ""}`;
    const group = this.pending.get(key);
    if (group) {
      group.count += count;
    } else {
      this.pending.set(key, { reason, httpStatus, cause, count });
    }
    if (this.shouldReport()) {
      this.emitPending();
    }
  }

  private shouldReport(): boolean {
    const now = Date.now();
    if (
      this.lastReportAtMs !== undefined &&
      now - this.lastReportAtMs < this.reportIntervalMs
    ) {
      return false;
    }
    this.lastReportAtMs = now;
    return true;
  }

  private emitPending(): void {
    for (const group of this.pending.values()) {
      this.emitReport(group);
    }
    this.pending.clear();
  }

  private reportUndelivered(): void {
    const now = Date.now();
    if (
      this.lastUndeliveredReportAtMs !== undefined &&
      now - this.lastUndeliveredReportAtMs < this.reportIntervalMs
    ) {
      return;
    }
    this.lastUndeliveredReportAtMs = now;
    console.error(
      JSON.stringify({
        level: "error",
        status: "error",
        category: TELEMETRY_UNDELIVERED_CATEGORY,
        event: TELEMETRY_UNDELIVERED_CATEGORY,
        message: `observability: ${this.size} log entries undelivered after a drain cycle gave up`,
        telemetryUndelivered: {
          undeliveredEntries: this.size,
          cause: this.lastFailure,
          cumulativeAbandonedCycles: this.abandonedCycles,
          maxBufferEntries: this.capacity,
        },
      })
    );
  }

  private emitReport(group: PendingDropGroup): void {
    // goes to the console, which does not use the intake (the Vercel log drain
    // carried it to Datadog until ISS-12796 deleted it on 2026-10-21).
    console.error(
      JSON.stringify({
        level: "error",
        status: "error",
        category: TELEMETRY_DROPPED_CATEGORY,
        event: TELEMETRY_DROPPED_CATEGORY,
        message: `observability: dropped ${group.count} log entries (${group.reason}); ${this.droppedTotal} since start`,
        telemetryDropped: {
          reason: group.reason,

          count: group.count,
          cause: group.cause,

          httpStatus: group.httpStatus,

          cumulativeDropped: this.droppedTotal,

          cumulativeByReason: { ...this.tally },
          bufferLength: this.size,
          maxBufferEntries: this.capacity,
        },
      })
    );
  }
}

function clampCapacity(maxEntries: number): number {
  if (!Number.isFinite(maxEntries)) {
    return MAX_BUFFER_ENTRIES;
  }
  return Math.min(
    MAX_CONFIGURABLE_BUFFER_ENTRIES,
    Math.max(1, Math.floor(maxEntries))
  );
}
