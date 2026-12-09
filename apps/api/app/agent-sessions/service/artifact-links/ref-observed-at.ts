/**
 * The instant to record for one edge: the ref's own `observedAt` when the
 * desktop stated a usable one, else the session-grain fallback.
 *
 * An unparseable string falls back rather than persisting `Invalid Date` — a
 * timestamp column is valid-or-absent, and the fallback is a real session
 * instant, so nothing here can write a value that is not a time.
 */
export function toRefContributedAt(
  observedAt: string | undefined,
  sessionContributedAt: Date
): Date {
  if (observedAt === undefined) {
    return sessionContributedAt;
  }
  const parsed = new Date(observedAt);
  return Number.isNaN(parsed.getTime()) ? sessionContributedAt : parsed;
}

/**
 * Fold one ref's `observedAt` into a merged view, LATEST-wins.
 *
 * The opposite rule to the role/relation fields beside it, which are
 * precedence- and first-wins: several refs can name the same target within one
 * session, and the contribution time is the newest of them, not the first seen.
 * The sibling branch lane (`branch-links.ts`) merges its own `observedAt` by
 * exactly this rule, so the recency facts cannot drift.
 */
export function mergeRefObservedAt(
  existing: { observedAt?: string },
  observedAt: string | undefined
): void {
  if (!observedAt) {
    return;
  }
  if (
    !existing.observedAt ||
    Date.parse(observedAt) > Date.parse(existing.observedAt)
  ) {
    existing.observedAt = observedAt;
  }
}
