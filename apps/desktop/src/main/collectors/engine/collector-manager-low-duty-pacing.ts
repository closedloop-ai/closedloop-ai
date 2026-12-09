const MIN_COOPERATIVE_IMPORT_PAUSE_MS = 10;
const MAX_COOPERATIVE_IMPORT_PAUSE_MS = 100;
const MIN_HISTORICAL_SESSION_IMPORT_PAUSE_MS = 0;
const MAX_HISTORICAL_SESSION_IMPORT_PAUSE_MS = 50;
const HISTORICAL_SESSION_IMPORT_PAUSE_MULTIPLIER = 0;

export const MIN_SOURCES_PER_LIVE_YIELD_QUANTUM = 10;

export const MAX_MS_PER_LIVE_YIELD_QUANTUM = 30_000;

export const MIN_SESSIONS_PER_LIVE_YIELD_QUANTUM = 100;

export type LiveYieldGate = {
  noteSourceCompleted(): void;
  noteParked(): void;
  noteUnparked(): void;
  noteSessionImported(): void;
  shouldYield(): boolean;
  shouldYieldMidSource(): boolean;
  sourcesThisQuantum(): number;
  sessionsThisQuantum(): number;
  workingMsThisQuantum(): number;
};

export function computeCooperativeImportPauseMs(
  sourceDurationMs: number
): number {
  return Math.min(
    MAX_COOPERATIVE_IMPORT_PAUSE_MS,
    Math.max(MIN_COOPERATIVE_IMPORT_PAUSE_MS, sourceDurationMs)
  );
}

export function computeHistoricalSessionImportPauseMs(
  sessionImportDurationMs: number
): number {
  return Math.min(
    MAX_HISTORICAL_SESSION_IMPORT_PAUSE_MS,
    Math.max(
      MIN_HISTORICAL_SESSION_IMPORT_PAUSE_MS,
      sessionImportDurationMs * HISTORICAL_SESSION_IMPORT_PAUSE_MULTIPLIER
    )
  );
}

export type ImportPauses = {
  afterLargeBacklogSource(sourceStartedAt: number): Promise<void>;
  afterHistoricalSession(sessionImportStartedAt: number): Promise<void>;
};

export function createImportPauses(options: {
  isStopped: () => boolean;
  delay: (ms: number) => Promise<void>;
}): ImportPauses {
  const pause = async (
    startedAt: number,
    computeMs: (elapsedMs: number) => number
  ): Promise<void> => {
    if (options.isStopped()) {
      return;
    }
    await options.delay(computeMs(Date.now() - startedAt));
  };
  return {
    afterLargeBacklogSource: (sourceStartedAt) =>
      pause(sourceStartedAt, computeCooperativeImportPauseMs),
    afterHistoricalSession: (sessionImportStartedAt) =>
      pause(sessionImportStartedAt, computeHistoricalSessionImportPauseMs),
  };
}

export function createLiveYieldGate(
  lowDutyImport: boolean,
  shouldYieldToLiveEvents: (() => boolean) | undefined,
  minSourcesPerQuantum: number = MIN_SOURCES_PER_LIVE_YIELD_QUANTUM,
  maxQuantumMs: number = MAX_MS_PER_LIVE_YIELD_QUANTUM,
  now: () => number = Date.now,
  minSessionsPerQuantum: number = MIN_SESSIONS_PER_LIVE_YIELD_QUANTUM
): LiveYieldGate {
  let completed = 0;
  let sessionsImported = 0;
  const quantumStartedAt = now();
  let parkedMsTotal = 0;
  let parkedAt: number | null = null;
  const workingMs = (): number => {
    const at = now();
    const parked = parkedMsTotal + (parkedAt === null ? 0 : at - parkedAt);
    return at - quantumStartedAt - parked;
  };
  return {
    noteSourceCompleted(): void {
      completed += 1;
    },
    noteSessionImported(): void {
      sessionsImported += 1;
    },
    noteParked(): void {
      parkedAt ??= now();
    },
    noteUnparked(): void {
      if (parkedAt === null) {
        return;
      }
      parkedMsTotal += now() - parkedAt;
      parkedAt = null;
    },
    shouldYield(): boolean {
      if (!lowDutyImport) {
        return false;
      }
      if (completed < minSourcesPerQuantum && workingMs() < maxQuantumMs) {
        return false;
      }
      return shouldYieldToLiveEvents?.() === true;
    },
    shouldYieldMidSource(): boolean {
      if (!lowDutyImport) {
        return false;
      }
      if (sessionsImported < minSessionsPerQuantum) {
        return false;
      }
      return shouldYieldToLiveEvents?.() === true;
    },
    sourcesThisQuantum(): number {
      return completed;
    },
    sessionsThisQuantum(): number {
      return sessionsImported;
    },
    workingMsThisQuantum(): number {
      return workingMs();
    },
  };
}
