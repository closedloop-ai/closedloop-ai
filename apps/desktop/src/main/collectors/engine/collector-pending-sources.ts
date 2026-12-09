import { stat as statAsync } from "node:fs/promises";
import path from "node:path";
import { SourceTimeoutStage } from "../../../shared/ingest-quarantine-contract.js";
import {
  type Harness,
  type HarnessCollector,
  narrowHarness,
  type SourceImportSnapshot,
} from "../types.js";
import type { CatchupCache } from "./catchup-cache.js";
import { yieldToEventLoop } from "./cooperative-yield.js";
import { HistoricalParseWorkerLimits } from "./historical-parse-worker-limits-and-clamping.js";
import { isMeasurableByteCount } from "./ingest-pending-bytes.js";
import {
  IMPORT_QUARANTINE_COOLDOWN_MS,
  type ParseQuarantine,
  type QuarantineFingerprint,
} from "./parse-quarantine.js";
import { isImportableSourcePath } from "./source-admission.js";
import type { HarnessWatcherEvent } from "./watcher.js";

export type PendingSource = {
  source: string;
  stat: ReturnType<CatchupCache["isUnchanged"]>["stat"];
  extraMtime: number | null;
  snapshot?: SourceImportSnapshot;
};

export const LARGE_IMPORT_BACKLOG_THRESHOLD = 50;

const COLLECT_PENDING_YIELD_EVERY = 256;

const PREWARM_STAT_CONCURRENCY = 64;

const LARGE_SOURCE_FIRST_DATA_DEFER_BYTES =
  HistoricalParseWorkerLimits.maxWorkerResponseTextBytes;

async function prewarmSourceStats(sources: readonly string[]): Promise<void> {
  for (
    let index = 0;
    index < sources.length;
    index += PREWARM_STAT_CONCURRENCY
  ) {
    const batch = sources.slice(index, index + PREWARM_STAT_CONCURRENCY);
    await Promise.all(
      batch.map((source) =>
        statAsync(source).then(
          () => undefined,
          () => undefined
        )
      )
    );
  }
}

export function quarantineFingerprintFromStat(
  stat: { mtimeMs: number; size: number } | null
): QuarantineFingerprint {
  if (!stat) {
    return null;
  }
  return { mtimeMs: stat.mtimeMs, size: stat.size };
}

async function readQuarantineFingerprint(
  source: string
): Promise<QuarantineFingerprint> {
  try {
    const stat = await statAsync(source);
    return { mtimeMs: stat.mtimeMs, size: stat.size };
  } catch {
    return null;
  }
}

export async function collectPendingSources(
  collector: HarnessCollector,
  cache: CatchupCache | undefined,
  sources: string[],
  existingSessionIds?: ReadonlySet<string>,
  foldedChildSessionIds?: Set<string>,
  quarantine?: ParseQuarantine
): Promise<PendingSource[]> {
  await prewarmSourceStats(sources);
  const { fileCollector, batchCollector } = narrowHarness(collector);
  await fileCollector?.prepareSourceBatch?.(sources);
  const pendingSources: PendingSource[] = [];
  let sourcesSinceYield = 0;
  for (const source of sources) {
    if (++sourcesSinceYield >= COLLECT_PENDING_YIELD_EVERY) {
      sourcesSinceYield = 0;
      await yieldToEventLoop();
    }
    if (quarantine?.hasEntry(source)) {
      const fingerprint = await readQuarantineFingerprint(source);
      if (quarantine.isQuarantined(source, fingerprint)) {
        continue;
      }
    }
    const extraMtime = fileCollector?.extraMtime
      ? fileCollector.extraMtime(source)
      : null;
    const decision =
      collector.batch || !cache
        ? { skip: false as const, stat: null }
        : resolveNonBatchSourceDecision(
            collector,
            cache,
            source,
            extraMtime,
            existingSessionIds,
            foldedChildSessionIds
          );
    if (decision.skip) {
      continue;
    }
    const snapshot = batchCollector?.sourceFingerprint
      ? { fingerprint: batchCollector.sourceFingerprint(source) }
      : undefined;
    pendingSources.push({ source, stat: decision.stat, extraMtime, snapshot });
  }
  pendingSources.sort(
    (a, b) =>
      pendingSourceLargeDeferRank(a) - pendingSourceLargeDeferRank(b) ||
      (b.stat?.mtimeMs ?? 0) - (a.stat?.mtimeMs ?? 0)
  );
  return pendingSources;
}

function resolveNonBatchSourceDecision(
  collector: HarnessCollector,
  cache: CatchupCache,
  source: string,
  extraMtime: number | null,
  existingSessionIds: ReadonlySet<string> | undefined,
  foldedChildSessionIds: Set<string> | undefined
): { skip: true } | { skip: false; stat: PendingSource["stat"] } {
  const { fileCollector } = narrowHarness(collector);
  const status = cache.isUnchanged(source, extraMtime);
  const isBurst =
    status.unchanged && fileCollector?.isBurstArtifactSource?.(source) === true;
  if (isBurst) {
    const foldedChildSessionId = foldedChildSessionIdForSource(
      collector,
      source,
      existingSessionIds
    );
    if (foldedChildSessionId) {
      foldedChildSessionIds?.add(foldedChildSessionId);
    }
    return { skip: true };
  }
  const skipUnchanged =
    status.unchanged &&
    !isOrphanedFromDb(
      collector,
      source,
      existingSessionIds,
      status.yieldedNoSession
    );
  if (skipUnchanged) {
    return { skip: true };
  }
  return { skip: false, stat: status.stat };
}

function foldedChildSessionIdForSource(
  collector: HarnessCollector,
  source: string,
  existingSessionIds: ReadonlySet<string> | undefined
): string | null {
  const { fileCollector } = narrowHarness(collector);
  if (!(existingSessionIds && fileCollector?.isBurstArtifactSource?.(source))) {
    return null;
  }
  const sessionId = fileCollector.sessionIdForSource?.(source) ?? null;
  if (!(sessionId && existingSessionIds.has(sessionId))) {
    return null;
  }
  return sessionId;
}

function isOrphanedFromDb(
  collector: HarnessCollector,
  source: string,
  existingSessionIds: ReadonlySet<string> | undefined,
  yieldedNoSession: boolean
): boolean {
  if (!existingSessionIds || yieldedNoSession) {
    return false;
  }
  const { fileCollector } = narrowHarness(collector);
  const sessionId = fileCollector?.sessionIdForSource?.(source) ?? null;
  if (sessionId === null) {
    return false;
  }
  return !existingSessionIds.has(sessionId);
}

function pendingSourceLargeDeferRank(source: PendingSource): number {
  const size = source.stat?.size ?? 0;
  return size > LARGE_SOURCE_FIRST_DATA_DEFER_BYTES ? 1 : 0;
}

export function sourcePathsForWatcherEvents(
  collector: HarnessCollector,
  events: HarnessWatcherEvent[]
): string[] {
  return sourcePathsForWatcherEventsWithOrigins(collector, events).sources;
}

export type WatcherEventSources = {
  sources: string[];
  changedPathsBySource: Map<string, string[]>;
};

export function sourcePathsForWatcherEventsWithOrigins(
  collector: HarnessCollector,
  events: HarnessWatcherEvent[]
): WatcherEventSources {
  const sources = new Set<string>();
  const originsBySource = new Map<string, Set<string>>();
  for (const event of events) {
    const changed = path.resolve(
      path.isAbsolute(event.filename)
        ? event.filename
        : path.join(event.root, event.filename)
    );
    const mapped = collector.sourcePathsForWatchEvent?.(
      event.root,
      event.filename
    ) ?? [changed];
    const changedIsAttributable =
      mapped.length === 1 && isImportableSourcePath(changed, [event.root]);
    for (const source of mapped) {
      const resolvedSource = path.resolve(source);
      if (!isImportableSourcePath(resolvedSource, [event.root])) {
        continue;
      }
      sources.add(resolvedSource);
      if (!changedIsAttributable) {
        continue;
      }
      const origins = originsBySource.get(resolvedSource);
      if (origins) {
        origins.add(changed);
      } else {
        originsBySource.set(resolvedSource, new Set([changed]));
      }
    }
  }
  const changedPathsBySource = new Map<string, string[]>();
  for (const [source, origins] of originsBySource) {
    changedPathsBySource.set(source, [...origins]);
  }
  return { sources: [...sources], changedPathsBySource };
}

const SOURCE_TIMEOUT_STAGE_REASON: Record<SourceTimeoutStage, string> = {
  [SourceTimeoutStage.Parse]: "wedged repeatedly",
  [SourceTimeoutStage.Import]:
    "exceeded the historical import bound repeatedly",
};

const IMPORT_DID_NOT_LAND_REASON =
  "was re-offered repeatedly without its import landing";

const SOURCE_TIMEOUT_STAGE_RETRY: Record<SourceTimeoutStage, string> = {
  [SourceTimeoutStage.Parse]:
    "it will be skipped on future launches until the transcript changes or its quarantine is cleared",
  [SourceTimeoutStage.Import]: `it will be skipped until the transcript changes or its ${IMPORT_QUARANTINE_COOLDOWN_MS}ms cooldown elapses, whichever comes first`,
};

export function recordSourceTimeout(
  stage: SourceTimeoutStage,
  quarantine: ParseQuarantine | undefined,
  harness: Harness,
  source: string,
  stat: { mtimeMs: number; size: number } | null,
  log: (message: string) => void,
  reason: string = SOURCE_TIMEOUT_STAGE_REASON[stage]
): boolean {
  if (!quarantine) {
    return false;
  }
  const nowQuarantined = quarantine.recordFailure(
    source,
    quarantineFingerprintFromStat(stat),
    stage
  );
  if (nowQuarantined) {
    log(
      `${stage} quarantine [${harness}]: ${source} ${reason} and is now quarantined; ${SOURCE_TIMEOUT_STAGE_RETRY[stage]}`
    );
  }
  return nowQuarantined;
}

export function settleSourceQuarantine(options: {
  quarantine: ParseQuarantine | undefined;
  harness: Harness;
  source: string;
  stat: { mtimeMs: number; size: number } | null;
  timedOut: boolean;
  didNotLand: boolean;
  batchSource: boolean;
  active: boolean;
  log: (message: string) => void;
}): boolean {
  const { quarantine } = options;
  if (!(quarantine && options.active)) {
    return false;
  }
  if (!(options.timedOut || options.didNotLand)) {
    quarantine.clear(options.source);
    return false;
  }
  if (options.batchSource) {
    return false;
  }
  return recordSourceTimeout(
    SourceTimeoutStage.Import,
    quarantine,
    options.harness,
    options.source,
    options.stat,
    options.log,
    options.timedOut
      ? SOURCE_TIMEOUT_STAGE_REASON[SourceTimeoutStage.Import]
      : IMPORT_DID_NOT_LAND_REASON
  );
}

export function createSourceBudgetSettler(options: {
  quarantine: ParseQuarantine | undefined;
  harness: Harness;
  source: string;
  stat: { mtimeMs: number; size: number } | null;
  batchSource: boolean;
  isActive: () => boolean;
  log: (message: string) => void;
}): {
  noteImportTimedOut(): void;
  noteImportDidNotLand(): void;
  settle(): boolean;
} {
  let timedOut = false;
  let didNotLand = false;
  let settled: boolean | null = null;
  return {
    noteImportTimedOut(): void {
      timedOut = true;
    },
    noteImportDidNotLand(): void {
      didNotLand = true;
    },
    settle(): boolean {
      settled ??= settleSourceQuarantine({
        active: options.isActive(),
        batchSource: options.batchSource,
        didNotLand,
        harness: options.harness,
        log: options.log,
        quarantine: options.quarantine,
        source: options.source,
        stat: options.stat,
        timedOut,
      });
      return settled;
    },
  };
}

export function willSourceBeRescanned(
  collector: HarnessCollector,
  source: string,
  existingSessionIds: ReadonlySet<string> | undefined,
  importedThisPass: ReadonlySet<string>,
  yieldedNoSession = false
): boolean {
  if (
    !isOrphanedFromDb(collector, source, existingSessionIds, yieldedNoSession)
  ) {
    return false;
  }
  const { fileCollector } = narrowHarness(collector);
  if (fileCollector?.isBurstArtifactSource?.(source) === true) {
    return false;
  }
  const sessionId = fileCollector?.sessionIdForSource?.(source) ?? null;
  return sessionId !== null && !importedThisPass.has(sessionId);
}

export type PendingSourceByteMeasurement = {
  totalBytes: number | null;
  bytesBySource: ReadonlyMap<string, number>;
};

async function readSourceSize(source: string): Promise<number | null> {
  try {
    const stat = await statAsync(source);
    return isMeasurableByteCount(stat.size) ? stat.size : null;
  } catch {
    return null;
  }
}

export async function measurePendingSourceBytes(
  pendingSources: readonly PendingSource[]
): Promise<PendingSourceByteMeasurement> {
  const bytesBySource = new Map<string, number>();
  const unsized: string[] = [];
  for (const pending of pendingSources) {
    const size = pending.stat?.size;
    if (isMeasurableByteCount(size)) {
      bytesBySource.set(pending.source, size);
    } else {
      unsized.push(pending.source);
    }
  }
  for (
    let index = 0;
    index < unsized.length;
    index += PREWARM_STAT_CONCURRENCY
  ) {
    const batch = unsized.slice(index, index + PREWARM_STAT_CONCURRENCY);
    const sizes = await Promise.all(batch.map(readSourceSize));
    for (const [offset, size] of sizes.entries()) {
      const source = batch[offset];
      if (size !== null && source !== undefined) {
        bytesBySource.set(source, size);
      }
    }
  }
  if (pendingSources.length > 0 && bytesBySource.size === 0) {
    return { totalBytes: null, bytesBySource };
  }
  let totalBytes = 0;
  for (const size of bytesBySource.values()) {
    totalBytes += size;
  }
  return { totalBytes, bytesBySource };
}
