import type { NormalizedSession } from "../collectors/types.js";

export function canReplaceSessionProjection(
  session: Pick<NormalizedSession, "sessionId" | "startedAt">
): boolean {
  return Boolean(session.sessionId && session.startedAt);
}
