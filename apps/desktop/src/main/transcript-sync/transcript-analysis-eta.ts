import { IMPORT_NO_MOVEMENT_GIVE_UP_MS } from "../../shared/historical-import-bounds.js";
import {
  defaultProfilingClock,
  type ProfilingClock,
  readMonotonicMs,
} from "../../shared/profiling.js";
import {
  ANALYSIS_ETA_CONTRACT_VERSION,
  AnalysisEtaConfidence,
  AnalysisEtaKind,
  AnalysisEtaUnavailableReason,
  AnalysisParserActivity,
  type TranscriptAnalysisEta,
} from "../../shared/transcript-analysis-eta-contract.js";
import type { TranscriptByteInventory } from "./transcript-byte-inventory-types.js";
import {
  ByteProgressKind,
  canStateParseTotal,
  type ParseProgressState,
} from "./transcript-byte-progress.js";
import {
  createThroughputWindow,
  MAX_THROUGHPUT_SAMPLES,
  MIN_SAMPLES_FOR_ESTIMATE,
} from "./transcript-throughput-window.js";

const MIN_OBSERVED_BYTES = 1024 * 1024;

const MIN_RETAINED_SPAN_MS = 2000;

const MATERIAL_INCREASE_RATIO = 0.2;

const GATE_CLOSE_FRACTION = 0.5;

export type AnalysisEtaPolicy = {
  maxSamples: number;
  minSamplesForEstimate: number;
  minRetainedSpanMs: number;
  minObservedBytes: number;
  stallAfterMs: number;
  materialIncreaseRatio: number;
};

export const DEFAULT_ANALYSIS_ETA_POLICY: AnalysisEtaPolicy = {
  materialIncreaseRatio: MATERIAL_INCREASE_RATIO,
  maxSamples: MAX_THROUGHPUT_SAMPLES,
  minObservedBytes: MIN_OBSERVED_BYTES,
  minRetainedSpanMs: MIN_RETAINED_SPAN_MS,
  minSamplesForEstimate: MIN_SAMPLES_FOR_ESTIMATE,
  stallAfterMs: IMPORT_NO_MOVEMENT_GIVE_UP_MS,
};

export type AnalysisEtaDeps = {
  clock?: ProfilingClock;
  policy?: AnalysisEtaPolicy;
};

export type AnalysisEtaObservation = {
  revision: number;
  parse: ParseProgressState;
  activity: AnalysisParserActivity;
};

export type AnalysisEtaFold = {
  report: (observation: AnalysisEtaObservation) => TranscriptAnalysisEta;
  current: () => TranscriptAnalysisEta;
  rebase: (next: TranscriptByteInventory) => AnalysisEtaFold;
};

type IntervalAnchor = {
  atMs: number;
  processedBytes: number;
};

export function createAnalysisEta(
  inventory: TranscriptByteInventory,
  deps: AnalysisEtaDeps = {}
): AnalysisEtaFold {
  const clock = deps.clock ?? defaultProfilingClock;
  const policy = deps.policy ?? DEFAULT_ANALYSIS_ETA_POLICY;
  const window = createThroughputWindow(
    policy.maxSamples,
    policy.minSamplesForEstimate
  );

  let anchor: IntervalAnchor | null = null;
  let lastAdvanceMs: number | null = null;
  let publishedRemainingMs: number | null = null;
  let lifetimeActiveMs = 0;
  let lifetimeObservedBytes = 0;
  let gateOpen = false;
  let superseded = false;
  let highestRevisionSeen = inventory.inventoryRevision;
  let state: TranscriptAnalysisEta = initialState(inventory);

  const common = {
    contractVersion: ANALYSIS_ETA_CONTRACT_VERSION,
    inventoryRevision: inventory.inventoryRevision,
  } as const;

  const commit = (next: TranscriptAnalysisEta): TranscriptAnalysisEta => {
    state = next;
    return state;
  };

  const breakChain = (next: TranscriptAnalysisEta): TranscriptAnalysisEta => {
    anchor = null;
    return commit(next);
  };

  const unavailableState = (
    reason: AnalysisEtaUnavailableReason
  ): TranscriptAnalysisEta => ({
    ...common,
    kind: AnalysisEtaKind.Unavailable,
    reason,
  });

  const unavailable = (
    reason: AnalysisEtaUnavailableReason
  ): TranscriptAnalysisEta => breakChain(unavailableState(reason));

  const complete = (): TranscriptAnalysisEta =>
    breakChain({ ...common, kind: AnalysisEtaKind.Complete });

  const calculating = (): TranscriptAnalysisEta =>
    commit({
      ...common,
      activeElapsedMs: lifetimeActiveMs,
      kind: AnalysisEtaKind.Calculating,
      retainedSampleCount: window.retainedSampleCount(),
    });

  const observeInterval = (nowMs: number, processedBytes: number): void => {
    if (lastAdvanceMs !== null && nowMs < lastAdvanceMs) {
      return;
    }
    if (anchor === null) {
      anchor = { atMs: nowMs, processedBytes };
      lastAdvanceMs = nowMs;
      return;
    }
    const deltaBytes = processedBytes - anchor.processedBytes;
    if (deltaBytes <= 0) {
      return;
    }
    const durationMs = nowMs - anchor.atMs;
    if (
      durationMs < policy.stallAfterMs &&
      window.add({ bytes: deltaBytes, durationMs })
    ) {
      lifetimeActiveMs += durationMs;
      lifetimeObservedBytes += deltaBytes;
    }
    anchor = { atMs: nowMs, processedBytes };
    lastAdvanceMs = nowMs;
  };

  const stallHere = (
    nowMs: number,
    processedBytes: number
  ): TranscriptAnalysisEta => {
    anchor = { atMs: nowMs, processedBytes };
    return commit(unavailableState(AnalysisEtaUnavailableReason.Stalled));
  };

  const updateGate = (totalBytes: number): void => {
    const requiredBytes = Math.min(
      policy.minObservedBytes,
      Math.floor(totalBytes / 2)
    );
    const samples = window.retainedSampleCount();
    const spanMs = window.retainedSpanMs();
    if (gateOpen) {
      gateOpen = !gateHasCollapsed(samples, spanMs, policy);
      return;
    }
    gateOpen =
      samples >= policy.minSamplesForEstimate &&
      spanMs >= policy.minRetainedSpanMs &&
      lifetimeObservedBytes >= requiredBytes;
  };

  const publish = (rawRemainingMs: number): number => {
    if (
      publishedRemainingMs === null ||
      rawRemainingMs <= publishedRemainingMs
    ) {
      publishedRemainingMs = rawRemainingMs;
      return rawRemainingMs;
    }
    const threshold = publishedRemainingMs * (1 + policy.materialIncreaseRatio);
    if (rawRemainingMs >= threshold) {
      publishedRemainingMs = rawRemainingMs;
      return rawRemainingMs;
    }
    return publishedRemainingMs;
  };

  const measure = (
    processedBytes: number,
    totalBytes: number
  ): TranscriptAnalysisEta => {
    updateGate(totalBytes);
    const rate = window.rateBytesPerMs();
    if (!(gateOpen && rate !== null)) {
      return calculating();
    }
    const remainingBytes = totalBytes - processedBytes;
    const rawRemainingMs = remainingBytes / rate;
    if (!(Number.isFinite(rawRemainingMs) && rawRemainingMs > 0)) {
      return calculating();
    }
    return commit({
      ...common,
      activeElapsedMs: lifetimeActiveMs,
      confidence: window.isFull()
        ? AnalysisEtaConfidence.Established
        : AnalysisEtaConfidence.Provisional,
      kind: AnalysisEtaKind.Measured,
      rawRemainingMs,
      remainingBytes,
      remainingMs: publish(rawRemainingMs),
      retainedSampleCount: window.retainedSampleCount(),
      throughputBytesPerMs: rate,
    });
  };

  const advanceRunning = (parse: ParseProgressState): TranscriptAnalysisEta => {
    if (parse.kind === ByteProgressKind.Empty) {
      return complete();
    }
    if (parse.kind === ByteProgressKind.Indeterminate) {
      return unavailable(AnalysisEtaUnavailableReason.ProgressIndeterminate);
    }
    if (parse.kind !== ByteProgressKind.Measured) {
      const unreachable: never = parse;
      return unreachable;
    }
    if (parse.totalBytes !== inventory.eligibleParseBytes) {
      return unavailable(AnalysisEtaUnavailableReason.ProgressIndeterminate);
    }
    if (parse.processedBytes >= parse.totalBytes) {
      return complete();
    }
    const nowMs = readMonotonicMs(clock);
    if (nowMs === null) {
      anchor = null;
      return state;
    }
    observeInterval(nowMs, parse.processedBytes);
    if (isStale(nowMs, lastAdvanceMs, policy.stallAfterMs)) {
      return stallHere(nowMs, parse.processedBytes);
    }
    return measure(parse.processedBytes, parse.totalBytes);
  };

  const report = (
    observation: AnalysisEtaObservation
  ): TranscriptAnalysisEta => {
    highestRevisionSeen = Math.max(highestRevisionSeen, observation.revision);
    if (superseded) {
      return state;
    }
    if (observation.revision > inventory.inventoryRevision) {
      superseded = true;
      return unavailable(AnalysisEtaUnavailableReason.Superseded);
    }
    if (observation.activity === AnalysisParserActivity.Failed) {
      return unavailable(AnalysisEtaUnavailableReason.Failed);
    }
    if (observation.activity === AnalysisParserActivity.Paused) {
      return unavailable(AnalysisEtaUnavailableReason.Paused);
    }
    if (observation.revision < inventory.inventoryRevision) {
      anchor = null;
      return state;
    }
    return advanceRunning(observation.parse);
  };

  const current = (): TranscriptAnalysisEta => {
    if (
      state.kind !== AnalysisEtaKind.Measured &&
      state.kind !== AnalysisEtaKind.Calculating
    ) {
      return state;
    }
    const nowMs = readMonotonicMs(clock);
    if (nowMs === null) {
      return state;
    }
    if (!isStale(nowMs, lastAdvanceMs, policy.stallAfterMs)) {
      return state;
    }
    return unavailableState(AnalysisEtaUnavailableReason.Stalled);
  };

  const fold: AnalysisEtaFold = {
    current,
    report,
    rebase: (next: TranscriptByteInventory) => {
      const accepted =
        next.inventoryRevision >= highestRevisionSeen &&
        next.inventoryRevision > inventory.inventoryRevision;
      if (accepted) {
        return createAnalysisEta(next, deps);
      }
      return fold;
    },
  };
  return fold;
}

function gateHasCollapsed(
  retainedSamples: number,
  retainedSpanMs: number,
  policy: AnalysisEtaPolicy
): boolean {
  return (
    retainedSamples < policy.minSamplesForEstimate * GATE_CLOSE_FRACTION ||
    retainedSpanMs < policy.minRetainedSpanMs * GATE_CLOSE_FRACTION
  );
}

function isStale(
  nowMs: number,
  lastAdvanceMs: number | null,
  stallAfterMs: number
): boolean {
  if (lastAdvanceMs === null) {
    return false;
  }
  return nowMs - lastAdvanceMs >= stallAfterMs;
}

function initialState(
  inventory: TranscriptByteInventory
): TranscriptAnalysisEta {
  const common = {
    contractVersion: ANALYSIS_ETA_CONTRACT_VERSION,
    inventoryRevision: inventory.inventoryRevision,
  } as const;
  if (!canStateParseTotal(inventory)) {
    return {
      ...common,
      kind: AnalysisEtaKind.Unavailable,
      reason: AnalysisEtaUnavailableReason.ProgressIndeterminate,
    };
  }
  if (inventory.eligibleParseBytes === 0) {
    return { ...common, kind: AnalysisEtaKind.Complete };
  }
  return {
    ...common,
    activeElapsedMs: 0,
    kind: AnalysisEtaKind.Calculating,
    retainedSampleCount: 0,
  };
}
