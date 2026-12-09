import { isMeasurableByteSize } from "./transcript-byte-inventory-fold.js";

export type ThroughputSample = {
  bytes: number;
  durationMs: number;
};

export const MIN_SAMPLES_FOR_ESTIMATE = 5;

export const MAX_THROUGHPUT_SAMPLES = 16;

export type ThroughputWindow = {
  add: (sample: ThroughputSample) => boolean;
  retainedSampleCount: () => number;
  rejectedSampleCount: () => number;
  retainedSpanMs: () => number;
  retainedObservedBytes: () => number;
  isFull: () => boolean;
  rateBytesPerMs: () => number | null;
};

export function createThroughputWindow(
  maxSamples: number = MAX_THROUGHPUT_SAMPLES,
  minSamplesForEstimate: number = MIN_SAMPLES_FOR_ESTIMATE
): ThroughputWindow {
  const samples: ThroughputSample[] = [];
  let rejected = 0;
  let retainedCache: readonly ThroughputSample[] | null = null;

  const add = (sample: ThroughputSample): boolean => {
    if (!isUsableSample(sample)) {
      rejected += 1;
      return false;
    }
    samples.push(sample);
    if (samples.length > maxSamples) {
      samples.shift();
    }
    retainedCache = null;
    return true;
  };

  const retained = (): readonly ThroughputSample[] => {
    if (retainedCache === null) {
      retainedCache = trimExtremes(samples, minSamplesForEstimate);
    }
    return retainedCache;
  };

  return {
    add,
    isFull: () => samples.length >= maxSamples,
    rejectedSampleCount: () => rejected,
    retainedObservedBytes: () => sumOf(retained(), (s) => s.bytes),
    retainedSampleCount: () => retained().length,
    retainedSpanMs: () => sumOf(retained(), (s) => s.durationMs),
    rateBytesPerMs: () => aggregateRate(retained(), minSamplesForEstimate),
  };
}

function isUsableSample(sample: ThroughputSample): boolean {
  return (
    isMeasurableByteSize(sample.bytes) &&
    sample.bytes > 0 &&
    Number.isFinite(sample.durationMs) &&
    sample.durationMs > 0
  );
}

function trimExtremes(
  samples: readonly ThroughputSample[],
  minSamplesForEstimate: number
): readonly ThroughputSample[] {
  if (samples.length < minSamplesForEstimate) {
    return [];
  }
  const byRate = [...samples].sort(
    (a, b) => a.bytes / a.durationMs - b.bytes / b.durationMs
  );
  return byRate.slice(1, byRate.length - 1);
}

function aggregateRate(
  retained: readonly ThroughputSample[],
  minSamplesForEstimate: number
): number | null {
  if (retained.length < minSamplesForEstimate) {
    return null;
  }
  const totalBytes = sumOf(retained, (s) => s.bytes);
  const totalMs = sumOf(retained, (s) => s.durationMs);
  if (!(Number.isSafeInteger(totalBytes) && totalBytes > 0)) {
    return null;
  }
  if (!(Number.isFinite(totalMs) && totalMs > 0)) {
    return null;
  }
  const rate = totalBytes / totalMs;
  if (!(Number.isFinite(rate) && rate > 0)) {
    return null;
  }
  return rate;
}

function sumOf(
  samples: readonly ThroughputSample[],
  pick: (sample: ThroughputSample) => number
): number {
  let total = 0;
  for (const sample of samples) {
    total += pick(sample);
  }
  return total;
}
