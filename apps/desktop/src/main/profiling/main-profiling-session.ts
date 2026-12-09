import { mkdirSync } from "node:fs";
import path from "node:path";
import { contentTracing } from "electron";
import {
  describeProfilingError,
  isProfilingTraceEnabled,
  ProfilingArtifactFile,
} from "../../shared/profiling.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import { startCpuProfiler, stopCpuProfiler } from "./cpu-profiler.js";
import { closeProfilingSinks, profileDir } from "./main-profiling-sinks.js";

const CONTENT_TRACE_CATEGORIES = [
  "devtools.timeline",
  "disabled-by-default-devtools.timeline",
  "v8",
  "v8.execute",
  "blink",
  "toplevel",
];

let contentTracingActive = false;

export function startMainProfiling(): void {
  const dir = profileDir();
  if (!dir) {
    return;
  }
  ensureProfileDir(dir);
  startCpuProfiler(profilingLog);
}

export function startMainContentTracing(): void {
  if (!isProfilingTraceEnabled(process.env)) {
    return;
  }
  contentTracing
    .startRecording({ included_categories: CONTENT_TRACE_CATEGORIES })
    .then(() => {
      contentTracingActive = true;
    })
    .catch((error: unknown) => {
      profilingLog(
        `content tracing failed to start: ${describeProfilingError(error)}`
      );
    });
}

export async function stopMainProfiling(): Promise<void> {
  const dir = profileDir();
  if (!dir) {
    return;
  }
  await stopCpuProfiler(
    path.join(dir, ProfilingArtifactFile.MainCpuProfile),
    profilingLog
  );
  await stopContentTracing(dir);
  await closeProfilingSinks();
}

const PROFILING_EXIT_TIMEOUT_MS = 30_000;

export function withProfilingExit(
  exit: (code: number) => void
): (code: number) => void {
  if (!profileDir()) {
    return exit;
  }
  return async (code: number) => {
    try {
      await Promise.race([
        stopMainProfiling(),
        new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            profilingLog(
              "profiling flush timed out during shutdown — exiting without waiting for artifacts"
            );
            resolve();
          }, PROFILING_EXIT_TIMEOUT_MS);
          timer.unref();
        }),
      ]);
    } finally {
      exit(code);
    }
  };
}

function ensureProfileDir(dir: string): void {
  try {
    mkdirSync(dir, { recursive: true });
  } catch (error) {
    profilingLog(
      `profile dir could not be created: ${describeProfilingError(error)}`
    );
  }
}

async function stopContentTracing(dir: string): Promise<void> {
  if (!contentTracingActive) {
    return;
  }
  contentTracingActive = false;
  try {
    await contentTracing.stopRecording(
      path.join(dir, ProfilingArtifactFile.ContentTrace)
    );
  } catch (error) {
    profilingLog(
      `content tracing failed to stop: ${describeProfilingError(error)}`
    );
  }
}

function profilingLog(message: string): void {
  gatewayLog.warn("profiling", message);
}
