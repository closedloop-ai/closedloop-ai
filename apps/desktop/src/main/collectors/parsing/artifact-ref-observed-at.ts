import type { NormalizedSession } from "@repo/lib/harness/types";
import { toCanonicalIso, validIso } from "../../database/db-helpers.js";

/**
 * The session-scoped source instant every scan-time artifact ref falls back to.
 *
 * Always canonical UTC 'Z' (ISS-5427): a parseable source value is normalized
 * with {@link toCanonicalIso}, and the unreachable `now`-less floor is minted by
 * `toISOString()`, which is canonical already.
 *
 * @param session the parsed session the refs are being extracted from.
 * @param now the caller's import clock — the last-resort floor only (see the
 *   file header); pass the same value the importer uses elsewhere.
 */
export function resolveSessionObservedAt(
  session: Pick<NormalizedSession, "startedAt">,
  now?: string
): string {
  const source = validIso(session.startedAt) ?? validIso(now);
  return source === null ? new Date().toISOString() : toCanonicalIso(source);
}

/**
 * The instant ONE artifact ref is stamped with: its own source event instant
 * when that instant is real, else the session-scoped fallback.
 *
 * Every extractor pass that has an event in scope must route through this rather
 * than writing `event.timestamp ?? ctx.observedAt` inline — the bare `??` has the
 * same defect the file header describes, one layer up: a junk `tu.timestamp` is
 * non-null, so it would win and `resolveSessionObservedAt`'s validated value
 * would never get a chance.
 *
 * Always canonical UTC 'Z' (ISS-5427): a real event instant is normalized with
 * {@link toCanonicalIso}, and the fallback arrives already canonical from
 * {@link resolveSessionObservedAt}.
 *
 * @param eventTime the ref's own instant (`tu.timestamp`, `msg.timestamp`,
 *   `committedAt`), unvalidated as it comes off the parser.
 * @param sessionObservedAt the already-resolved `ctx.observedAt` fallback.
 */
export function resolveRefObservedAt(
  eventTime: string | null | undefined,
  sessionObservedAt: string
): string {
  const own = validIso(eventTime);
  return own === null ? sessionObservedAt : toCanonicalIso(own);
}
