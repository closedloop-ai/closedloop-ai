import { mkdirSync } from "node:fs";
import path from "node:path";
import {
  describeProfilingError,
  ProfilingArtifactFile,
  type ProfilingEnv,
  resolveProfilingDir,
} from "../../shared/profiling.js";
import type { MeasureOpOptions } from "../database/db-host/db-host-memory-watchdog.js";
import type { BoundedLaneTiming } from "../database/db-host/heavy-op-gate.js";
import { startCpuProfiler, stopCpuProfiler } from "./cpu-profiler.js";
import { createJsonlSink, type JsonlSink } from "./jsonl-sink.js";

export type DbHostProfilingSession = {
  measureOpOptions: MeasureOpOptions;
  onBoundedTiming: (op: string, timing: BoundedLaneTiming) => void;
  stop(): Promise<void>;
};

export function startDbHostProfiling(
  env: ProfilingEnv,
  log: (message: string) => void
): DbHostProfilingSession | null {
  const dir = resolveProfilingDir(env);
  if (!dir) {
    return null;
  }
  try {
    mkdirSync(dir, { recursive: true });
  } catch (error) {
    log(`profile dir could not be created: ${describeProfilingError(error)}`);
  }
  startCpuProfiler(log);
  const sink: JsonlSink = createJsonlSink(
    path.join(dir, ProfilingArtifactFile.DbOps)
  );
  const laneSink: JsonlSink = createJsonlSink(
    path.join(dir, ProfilingArtifactFile.DbLane)
  );
  return {
    measureOpOptions: { profiling: { sink } },
    onBoundedTiming(op, timing): void {
      laneSink.append({ op, ...timing, ts: Date.now() });
    },
    async stop(): Promise<void> {
      await stopCpuProfiler(
        path.join(dir, ProfilingArtifactFile.DbHostCpuProfile),
        log
      );
      await sink.close();
      await laneSink.close();
    },
  };
}
