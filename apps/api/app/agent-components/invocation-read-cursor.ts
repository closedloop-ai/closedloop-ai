import {
  POSTGRES_INT4_MAX,
  POSTGRES_INT4_MIN,
} from "@closedloop-ai/loops-api/column-limits";
import { z } from "zod";
import { isUuid } from "@/lib/is-uuid";

export type InvocationReadCursor = {
  invokedAtMs: number | null;
  generationId: string;
  sequence: number;
  externalInvocationId: string;
};

const MAX_DATE_MS = 8_640_000_000_000_000;

const CURSOR_SCHEMA = z.object({
  t: z.number().int().min(-MAX_DATE_MS).max(MAX_DATE_MS).nullable(),
  g: z.string().refine(isUuid),
  s: z.number().int().min(POSTGRES_INT4_MIN).max(POSTGRES_INT4_MAX),
  e: z.string(),
});

export function encodeInvocationReadCursor(
  cursor: InvocationReadCursor
): string {
  return Buffer.from(
    JSON.stringify({
      t: cursor.invokedAtMs,
      g: cursor.generationId,
      s: cursor.sequence,
      e: cursor.externalInvocationId,
    }),
    "utf8"
  ).toString("base64url");
}

export function decodeInvocationReadCursor(
  raw: string
): InvocationReadCursor | null {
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
    invokedAtMs: parsed.data.t,
    generationId: parsed.data.g,
    sequence: parsed.data.s,
    externalInvocationId: parsed.data.e,
  };
}

export function invocationReadCursorWhere(cursor: InvocationReadCursor) {
  const afterTies = { OR: tiebreakAfter(cursor) };
  if (cursor.invokedAtMs === null) {
    return { AND: [{ invokedAt: null }, afterTies] };
  }
  const invokedAt = new Date(cursor.invokedAtMs);
  return {
    OR: [
      { invokedAt: { lt: invokedAt } },
      { invokedAt: null },
      { AND: [{ invokedAt }, afterTies] },
    ],
  };
}

function tiebreakAfter(cursor: InvocationReadCursor) {
  const { generationId, sequence, externalInvocationId } = cursor;
  return [
    { generationId: { gt: generationId } },
    { generationId, sequence: { gt: sequence } },
    {
      generationId,
      sequence,
      externalInvocationId: { gt: externalInvocationId },
    },
  ];
}
