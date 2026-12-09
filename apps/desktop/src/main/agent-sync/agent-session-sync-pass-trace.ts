export const SyncPassTrigger = {
  WorkArrival: "work-arrival",
  Poll: "poll",
  Refresh: "refresh",
  AckContinue: "ack-continue",
} as const;
export type SyncPassTrigger =
  (typeof SyncPassTrigger)[keyof typeof SyncPassTrigger];

export const SyncPassOutcome = {
  Sent: "sent",
  Idle: "idle",
  Abandoned: "abandoned",
  Failed: "failed",
} as const;
export type SyncPassOutcome =
  (typeof SyncPassOutcome)[keyof typeof SyncPassOutcome];

export type SyncPassTraceSample = {
  trigger: SyncPassTrigger;
  firedAtMs: number;
  admittedAtMs: number;
  startedAtMs: number | null;
  completedAtMs: number;
  outcome: SyncPassOutcome;
};

export const SYNC_PASS_TRACE_SLOW_TOTAL_MS = 10_000;

export function formatSyncPassTrace(sample: SyncPassTraceSample): string {
  const admittedGap = Math.max(0, sample.admittedAtMs - sample.firedAtMs);
  const startedGap =
    sample.startedAtMs === null
      ? null
      : Math.max(0, sample.startedAtMs - sample.admittedAtMs);
  const completedGap = Math.max(
    0,
    sample.completedAtMs - (sample.startedAtMs ?? sample.admittedAtMs)
  );
  const startedPart =
    startedGap === null
      ? "admitted→started=n/a"
      : `admitted→started=${startedGap}ms`;
  return (
    `pass trace: trigger=${sample.trigger} fired→admitted=${admittedGap}ms ` +
    `${startedPart} started→completed=${completedGap}ms outcome=${sample.outcome}`
  );
}

export function isSlowSyncPass(sample: SyncPassTraceSample): boolean {
  return (
    sample.completedAtMs - sample.firedAtMs >= SYNC_PASS_TRACE_SLOW_TOTAL_MS
  );
}
