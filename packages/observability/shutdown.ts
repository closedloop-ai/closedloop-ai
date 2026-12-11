import { log } from "./log";

export const DEFAULT_LOG_FLUSH_DEADLINE_MS = 5000;

export async function flushLogsWithDeadline(
  deadlineMs = DEFAULT_LOG_FLUSH_DEADLINE_MS
): Promise<void> {
  try {
    await Promise.race([log.flush(), waitForDeadline(deadlineMs)]);
  } catch {}
}

export function waitForDeadline(deadlineMs: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, deadlineMs).unref?.();
  });
}
