import { z } from "zod";
import type { NormalizedSession } from "../types.js";

const INVALID_STATE_ERROR_CODE = "ERR_INVALID_STATE";

const SQLITE_PRIMARY_CODE_MODULUS = 256;

const RETRYABLE_SQLITE_PRIMARY_CODES: ReadonlySet<number> = new Set([
  5, 6, 7, 9, 10, 15,
]);

const CORRUPT_SQLITE_PRIMARY_CODES: ReadonlySet<number> = new Set([11, 26]);

const CELL_PREVIEW_MAX_CHARS = 64;

const nodeErrorShapeSchema = z.object({
  code: z.string().optional(),
  errcode: z.number().optional(),
});

export const OpencodeParseFailureKind = {
  StoreUnreadable: "storeUnreadable",
  StoreCorrupt: "storeCorrupt",
  MalformedRow: "malformedRow",
} as const;
export type OpencodeParseFailureKind =
  (typeof OpencodeParseFailureKind)[keyof typeof OpencodeParseFailureKind];

export type OpencodeDroppedSession = {
  sessionId: string;
  reason: string;
};

export type OpencodeSessionLoad = {
  sessions: NormalizedSession[];
  droppedSessions: OpencodeDroppedSession[];
};

export function classifyOpencodeParseFailure(
  error: unknown
): OpencodeParseFailureKind {
  const parsed = nodeErrorShapeSchema.safeParse(error);
  if (!parsed.success) {
    return OpencodeParseFailureKind.MalformedRow;
  }
  const { code, errcode } = parsed.data;
  const primary =
    errcode === undefined ? undefined : errcode % SQLITE_PRIMARY_CODE_MODULUS;
  if (primary !== undefined && CORRUPT_SQLITE_PRIMARY_CODES.has(primary)) {
    return OpencodeParseFailureKind.StoreCorrupt;
  }
  const isRetryable =
    code === INVALID_STATE_ERROR_CODE ||
    (primary !== undefined && RETRYABLE_SQLITE_PRIMARY_CODES.has(primary));
  return isRetryable
    ? OpencodeParseFailureKind.StoreUnreadable
    : OpencodeParseFailureKind.MalformedRow;
}

export function describeOpencodeParseFailure(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function describeOpencodeCell(value: unknown): string {
  if (value instanceof Uint8Array) {
    return `Uint8Array ${value.byteLength} bytes`;
  }
  if (typeof value === "string") {
    return `string ${JSON.stringify(value.slice(0, CELL_PREVIEW_MAX_CHARS))}`;
  }
  if (value !== null && typeof value === "object") {
    return `object ${Object.prototype.toString.call(value)}`;
  }
  const preview = String(value).slice(0, CELL_PREVIEW_MAX_CHARS);
  return `${typeof value} ${JSON.stringify(preview)}`;
}

export function resolveSummaryColumnProbeFailure(
  error: unknown,
  report: (message: string) => void
): false {
  if (opencodeParseFailureAbortsLoad(classifyOpencodeParseFailure(error))) {
    throw error;
  }
  report(
    `summary-column probe failed durably (${describeOpencodeParseFailure(error)}); falling back to the legacy schema, so summary_* diff stats are unavailable for this store`
  );
  return false;
}

export function opencodeParseFailureAbortsLoad(
  kind: OpencodeParseFailureKind
): boolean {
  switch (kind) {
    case OpencodeParseFailureKind.StoreUnreadable:
      return true;
    case OpencodeParseFailureKind.StoreCorrupt:
      return true;
    case OpencodeParseFailureKind.MalformedRow:
      return false;
    default: {
      const exhaustive: never = kind;
      return exhaustive;
    }
  }
}
