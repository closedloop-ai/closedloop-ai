const DEFAULT_SERVICE_TIME_ALPHA = 0.3;

export type ServiceTimeTracker = {
  record(ms: number): void;
  observedMs(): number | null;
};

export function createServiceTimeTracker(
  alpha: number = DEFAULT_SERVICE_TIME_ALPHA
): ServiceTimeTracker {
  let estimate: number | null = null;
  return {
    record(ms: number): void {
      if (!Number.isFinite(ms) || ms < 0) {
        return;
      }
      estimate = estimate === null ? ms : alpha * ms + (1 - alpha) * estimate;
    },
    observedMs: () => estimate,
  };
}

export function nextPollIntervalMs(opts: {
  observedServiceMs: number | null;
  floorMs: number;
  ceilingMs: number;
}): number {
  const { observedServiceMs, floorMs, ceilingMs } = opts;
  const ceiling = Math.max(floorMs, ceilingMs);
  if (observedServiceMs === null || !Number.isFinite(observedServiceMs)) {
    return floorMs;
  }
  return Math.min(ceiling, Math.max(floorMs, Math.ceil(observedServiceMs)));
}
