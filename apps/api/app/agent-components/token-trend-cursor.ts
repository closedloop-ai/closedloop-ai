import { isUuid } from "@/lib/is-uuid";
import { decodeTimeIdCursor, encodeTimeIdCursor } from "@/lib/time-id-cursor";

export type TokenTrendCursor = {
  sessionStartedAtMs: number;
  agentSessionId: string;
};

export function encodeTokenTrendCursor(cursor: TokenTrendCursor): string {
  return encodeTimeIdCursor(cursor.sessionStartedAtMs, cursor.agentSessionId);
}

export function decodeTokenTrendCursor(raw: string): TokenTrendCursor | null {
  const decoded = decodeTimeIdCursor(raw, isUuid);
  if (!decoded) {
    return null;
  }
  return { sessionStartedAtMs: decoded.ms, agentSessionId: decoded.id };
}

export function tokenTrendCursorWhere(cursor: TokenTrendCursor) {
  const startedAt = new Date(cursor.sessionStartedAtMs);
  return {
    OR: [
      { session: { sessionStartedAt: { lt: startedAt } } },
      {
        session: { sessionStartedAt: startedAt },
        agentSessionId: { gt: cursor.agentSessionId },
      },
    ],
  };
}
