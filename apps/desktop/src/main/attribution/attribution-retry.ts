import { z } from "zod";
import { exponentialBackoffMs } from "../../shared/exponential-backoff.js";

export const attributionRetryState = z.object({
  signature: z.string(),
  consecutive: z.int().positive(),
  attempts: z.int().positive(),
  nextAttemptAt: z.int().nonnegative().optional(),
});

export type AttributionRetryState = z.infer<typeof attributionRetryState>;

export function nextAttributionRetry(
  before: AttributionRetryState | undefined,
  signature: string,
  { minimumWaitMs = 0, pauseAfterIdentical = true } = {}
): AttributionRetryState {
  const attempts = Math.min((before?.attempts ?? 0) + 1, 5);
  const consecutive =
    before?.signature === signature
      ? Math.min(before.consecutive + 1, maxIdenticalFailures)
      : 1;
  return {
    signature,
    consecutive,
    attempts,
    nextAttemptAt:
      !pauseAfterIdentical || consecutive < maxIdenticalFailures
        ? Math.min(
            Number.MAX_SAFE_INTEGER,
            Date.now() +
              Math.max(
                minimumWaitMs,
                exponentialBackoffMs(attempts, 30_000, 300_000)
              )
          )
        : undefined,
  };
}

export function retryIsDue(retry: AttributionRetryState | undefined): boolean {
  return (
    !retry ||
    (retry.nextAttemptAt !== undefined && Date.now() >= retry.nextAttemptAt)
  );
}

const maxIdenticalFailures = 3;
