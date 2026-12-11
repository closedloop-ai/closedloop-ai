export const ProfilingEnvVar = {
  Dir: "CLOSEDLOOP_PROFILE_DIR",
  Trace: "CLOSEDLOOP_PROFILE_TRACE",
  RendererBuild: "CLOSEDLOOP_PROFILE_RENDERER_BUILD",
} as const;

export type ProfilingEnvVar =
  (typeof ProfilingEnvVar)[keyof typeof ProfilingEnvVar];

export const PROFILING_TRACE_ENABLED_VALUE = "1";

export const PROFILING_RENDERER_BUILD_ENABLED_VALUE = "1";

export const ProfilingArtifactFile = {
  DbOps: "db-ops.jsonl",
  DbLane: "db-lane.jsonl",
  Ipc: "ipc.jsonl",
  RenderCommits: "render-commits.jsonl",
  MainCpuProfile: "main.cpuprofile",
  DbHostCpuProfile: "dbhost.cpuprofile",
  ContentTrace: "content-trace.json",
} as const;

export type ProfilingArtifactFile =
  (typeof ProfilingArtifactFile)[keyof typeof ProfilingArtifactFile];

export type ProfilingDbOpRow = {
  op: string;
  ms: number;
  ts: number;
};

export type ProfilingIpcRow = {
  channel: string;
  ms: number;
  responseBytes?: number;
  ts: number;
};

export type ProfilingRenderCommitRow = {
  view: string;
  phase: string;
  cause: string;
  actualMs: number;
  ts: number;
};

export type ProfilingLaneRow = {
  op: string;
  admitMs: number;
  queueMs: number;
  reAdmitMs: number;
  execMs: number;
  queued: boolean;
  activeOnArrival: number;
  waitingOnArrival: number;
  ts: number;
};

export type ProfilingRow =
  | ProfilingDbOpRow
  | ProfilingIpcRow
  | ProfilingLaneRow
  | ProfilingRenderCommitRow
  | ProfilingDroppedRowsMarker;

export const PROFILING_DROPPED_ROWS_KEY = "perfSinkDroppedRows";

export type ProfilingDroppedRowsMarker = {
  [PROFILING_DROPPED_ROWS_KEY]: number;
  ts: number;
};

export type ProfilingSink<TRow extends ProfilingRow> = {
  append(row: TRow): void;
};

export type ProfilingClock = {
  nowMs(): number;
  nowEpochMs(): number;
};

export const defaultProfilingClock: ProfilingClock = {
  nowMs: () => performance.now(),
  nowEpochMs: () => Date.now(),
};

export type ProfilingEnv = Record<string, string | undefined>;

export function readMonotonicMs(clock: ProfilingClock): number | null {
  try {
    const now = clock.nowMs();
    return Number.isFinite(now) ? now : null;
  } catch {
    return null;
  }
}

export function resolveProfilingDir(env: ProfilingEnv): string | null {
  const dir = env[ProfilingEnvVar.Dir];
  if (typeof dir !== "string" || dir.trim() === "") {
    return null;
  }
  return dir;
}

export function describeProfilingError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function isProfilingTraceEnabled(env: ProfilingEnv): boolean {
  return (
    resolveProfilingDir(env) !== null &&
    env[ProfilingEnvVar.Trace] === PROFILING_TRACE_ENABLED_VALUE
  );
}

export function isProfilingRendererBuildEnabled(env: ProfilingEnv): boolean {
  return (
    env[ProfilingEnvVar.RendererBuild] ===
    PROFILING_RENDERER_BUILD_ENABLED_VALUE
  );
}
