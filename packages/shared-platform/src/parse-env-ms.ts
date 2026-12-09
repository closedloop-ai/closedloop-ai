/// <reference types="node" />

export const MIN_TIMER_DELAY_MS = 1;
export const MAX_TIMER_DELAY_MS = 2_147_483_647;

export function parsePositiveEnvMs(
  name: string,
  defaultMs: number,
  warn: EnvWarnSink = (message, context) => {
    console.warn(message, context);
  }
): number {
  const raw = process.env[name];
  if (raw === undefined) {
    return defaultMs;
  }
  const value = Number(raw);
  if (
    !Number.isFinite(value) ||
    value < MIN_TIMER_DELAY_MS ||
    value > MAX_TIMER_DELAY_MS
  ) {
    warn(`Invalid ${name}, defaulting to ${defaultMs}`, { value: raw });
    return defaultMs;
  }
  return value;
}

export type EnvWarnSink = (message: string, context: { value: string }) => void;

export function clampTimerDelayMs(
  value: unknown,
  onRejected?: TimerDelayRejectionSink
): number | undefined {
  const clamped =
    typeof value === "number" && Number.isFinite(value) && value > 0
      ? Math.min(
          Math.max(Math.trunc(value), MIN_TIMER_DELAY_MS),
          MAX_TIMER_DELAY_MS
        )
      : undefined;
  if (value !== undefined && clamped !== value) {
    onRejected?.({ value, clampedTo: clamped });
  }
  return clamped;
}

export type TimerDelayRejectionSink = (context: {
  value: unknown;
  clampedTo: number | undefined;
}) => void;
