import { stat } from "node:fs/promises";
import type { StorePerfDiagnostics } from "../../telemetry/telemetry-protocol.js";
import { STORE_INTEGRITY_INTERVAL_MS_DEFAULT } from "../database-integrity/store-integrity-probe.js";
import { isMissingFileError, WAL_SIDECAR_SUFFIX } from "../prisma-client.js";
import {
  QUERY_DURATION_BUCKET_BOUNDS_MS,
  type QueryPerfRecorder,
} from "./db-host-query-perf.js";

export type StoreSizeSample = {
  dbSizeBytes?: number;
  walSizeBytes?: number;
};

export type StorePerfSampler = {
  sampleOnce(): Promise<StorePerfDiagnostics | null>;
  whenSamplesSettled(): Promise<void>;
  stop(): void;
};

export type StorePerfSamplerOptions = {
  databasePath: string;
  recorder: QueryPerfRecorder;
  emit: (sample: StorePerfDiagnostics) => void;
  intervalMs?: number;
  log?: (message: string) => void;
};

export async function readStoreSizeSample(
  databasePath: string
): Promise<StoreSizeSample> {
  const [dbSizeBytes, walSizeBytes] = await Promise.all([
    fileSizeBytes(databasePath, false),
    fileSizeBytes(`${databasePath}${WAL_SIDECAR_SUFFIX}`, true),
  ]);
  const sample: StoreSizeSample = {};
  if (dbSizeBytes !== null) {
    sample.dbSizeBytes = dbSizeBytes;
  }
  if (walSizeBytes !== null) {
    sample.walSizeBytes = walSizeBytes;
  }
  return sample;
}

export function startStorePerfSampler(
  options: StorePerfSamplerOptions
): StorePerfSampler {
  const intervalMs = options.intervalMs ?? STORE_INTEGRITY_INTERVAL_MS_DEFAULT;
  const log = options.log ?? (() => undefined);

  async function sampleOnce(): Promise<StorePerfDiagnostics | null> {
    const queries = options.recorder.drain();
    if (queries === null) {
      return null;
    }
    const sizes = await readStoreSizeSample(options.databasePath);
    const sample: StorePerfDiagnostics = {
      windowMs: queries.windowMs,
      slowQueryThresholdMs: queries.slowQueryThresholdMs,
      bucketBoundsMs: [...QUERY_DURATION_BUCKET_BOUNDS_MS],
      families: queries.families,
      ...sizes,
    };
    options.emit(sample);
    return sample;
  }

  let samplesSettled: Promise<unknown> = Promise.resolve();

  const timer = setInterval(() => {
    const tick = sampleOnce().catch((error: unknown) => {
      const detail = error instanceof Error ? error.message : String(error);
      log(`store perf sampler: sample failed (${detail})`);
    });
    samplesSettled = Promise.all([samplesSettled, tick]);
  }, intervalMs);
  timer.unref?.();

  return {
    sampleOnce,
    whenSamplesSettled(): Promise<void> {
      return samplesSettled.then(() => undefined);
    },
    stop(): void {
      clearInterval(timer);
    },
  };
}

async function fileSizeBytes(
  filePath: string,
  absentIsZero: boolean
): Promise<number | null> {
  try {
    const stats = await stat(filePath);
    return stats.size;
  } catch (error) {
    if (absentIsZero && isMissingFileError(error)) {
      return 0;
    }
    return null;
  }
}
