/**
 * Records how and when a promise settles, so a fake-timer test can assert it is
 * still pending at one instant and settled at the next.
 */
export type Tracked = {
  outcome: "pending" | "resolved" | "rejected";
  /** ms of (fake) clock between `track` and the settle. */
  settledAfterMs?: number;
  error?: unknown;
};

export function track(promise: Promise<unknown>): Tracked {
  const startedAt = Date.now();
  const tracked: Tracked = { outcome: "pending" };
  promise.then(
    () => {
      tracked.outcome = "resolved";
      tracked.settledAfterMs = Date.now() - startedAt;
    },
    (error: unknown) => {
      tracked.outcome = "rejected";
      tracked.settledAfterMs = Date.now() - startedAt;
      tracked.error = error;
    }
  );
  return tracked;
}

export function errorMessage(error: unknown): string | undefined {
  return error instanceof Error ? error.message : undefined;
}
