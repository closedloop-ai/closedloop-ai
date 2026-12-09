import { z } from "zod";

export type LocalInvocationReadCursor = {
  invokedAt: string | null;
  sessionId: string;
  sequence: number;
  externalInvocationId: string;
};

type LocalInvocationReadCursorSql = {
  clause: string;
  params: (string | number)[];
};

const CURSOR_SCHEMA = z.object({
  t: z.string().nullable(),
  s: z.string(),
  q: z.number().int().min(Number.MIN_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER),
  e: z.string(),
});

export function encodeLocalInvocationReadCursor(
  cursor: LocalInvocationReadCursor
): string {
  return Buffer.from(
    JSON.stringify({
      t: cursor.invokedAt,
      s: cursor.sessionId,
      q: cursor.sequence,
      e: cursor.externalInvocationId,
    }),
    "utf8"
  ).toString("base64url");
}

export function decodeLocalInvocationReadCursor(
  raw: string
): LocalInvocationReadCursor | null {
  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  const parsed = CURSOR_SCHEMA.safeParse(decoded);
  if (!parsed.success) {
    return null;
  }
  return {
    invokedAt: parsed.data.t,
    sessionId: parsed.data.s,
    sequence: parsed.data.q,
    externalInvocationId: parsed.data.e,
  };
}

export function localInvocationReadCursorSql(
  cursor: LocalInvocationReadCursor
): LocalInvocationReadCursorSql {
  const ties = localInvocationCursorTiebreakSql(cursor);
  if (cursor.invokedAt === null) {
    return {
      clause: `(invoked_at IS NULL AND ${ties.clause})`,
      params: ties.params,
    };
  }
  return {
    clause: `(invoked_at < ? OR invoked_at IS NULL OR (invoked_at = ? AND ${ties.clause}))`,
    params: [cursor.invokedAt, cursor.invokedAt, ...ties.params],
  };
}

function localInvocationCursorTiebreakSql(
  cursor: LocalInvocationReadCursor
): LocalInvocationReadCursorSql {
  return {
    clause:
      "(session_id > ? OR (session_id = ? AND sequence > ?) OR (session_id = ? AND sequence = ? AND external_invocation_id > ?))",
    params: [
      cursor.sessionId,
      cursor.sessionId,
      cursor.sequence,
      cursor.sessionId,
      cursor.sequence,
      cursor.externalInvocationId,
    ],
  };
}
