import { appendFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { PoolTelemetrySample } from "@repo/database";

export const PERF_PROFILE_DIR_ENV = "CLOSEDLOOP_PROFILE_DIR";

export const PERF_POOL_WAIT_FILE_NAME = "api-pool-wait.jsonl";

export const PERF_POOL_GAUGE_FILE_NAME = "api-pool-gauges.jsonl";

const DURATION_METRICS = [
  "db_pool_acquire_wait",
  "db_pool_checkout_duration",
] as const;

export type PerfPoolWaitRow = PoolTelemetrySample & { readonly ts: number };

export function createPerfPoolWaitSink(
  profileDir: string | undefined
): ((sample: PoolTelemetrySample) => void) | null {
  const trimmed = profileDir?.trim();
  if (!(trimmed && path.isAbsolute(trimmed))) {
    return null;
  }
  const waitPath = path.join(trimmed, PERF_POOL_WAIT_FILE_NAME);
  const gaugePath = path.join(trimmed, PERF_POOL_GAUGE_FILE_NAME);
  try {
    writeFileSync(waitPath, "", "utf8");
    writeFileSync(gaugePath, "", "utf8");
  } catch {
    return null;
  }

  const durations = new Set<string>(DURATION_METRICS);
  return (sample: PoolTelemetrySample): void => {
    const row: PerfPoolWaitRow = { ...sample, ts: Date.now() };
    try {
      appendFileSync(
        durations.has(sample.metric) ? waitPath : gaugePath,
        `${JSON.stringify(row)}\n`,
        "utf8"
      );
    } catch {}
  };
}
