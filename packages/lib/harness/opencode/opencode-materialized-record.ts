import { z } from "zod";
import { protoSafeRecord } from "../../security/proto-safe-record";
import type {
  NormalizedApiError,
  NormalizedDiffStats,
  NormalizedMessage,
  NormalizedTokenRecord,
  NormalizedToolResultError,
  NormalizedToolUse,
  NormalizedTurnDuration,
} from "../types";

export const OPENCODE_MATERIALIZED_SCHEMA_VERSION = 1;

export const OpencodeMaterializedRecordKind = {
  Session: "session",
  Message: "message",
  ToolUse: "toolUse",
  Token: "token",
  ApiError: "apiError",
  ToolError: "toolError",
  TurnDuration: "turnDuration",
} as const;
export type OpencodeMaterializedRecordKind =
  (typeof OpencodeMaterializedRecordKind)[keyof typeof OpencodeMaterializedRecordKind];

const fullTokenCountsSchema = z.object({
  input: z.number(),
  output: z.number(),
  cacheRead: z.number(),
  cacheWrite: z.number(),
});

const messageTokenCountsSchema = z.object({
  input: z.number(),
  output: z.number(),
  cacheRead: z.number().optional(),
  cacheWrite: z.number().optional(),
});

const diffStatsSchema = z.object({
  filesChanged: z.number(),
  linesAdded: z.number(),
  linesRemoved: z.number(),
});

export const opencodeSessionRecordSchema = z.object({
  t: z.literal(OpencodeMaterializedRecordKind.Session),
  v: z.number(),
  sessionId: z.string(),
  name: z.string(),
  cwd: z.string().nullable(),
  model: z.string().nullable(),
  version: z.string().nullable(),
  slug: z.string().nullable(),
  startedAt: z.string().nullable(),
  endedAt: z.string().nullable(),
  userMessages: z.number(),
  assistantMessages: z.number(),
  thinkingBlockCount: z.number(),
  permissionMode: z.string().nullable(),
  entrypoint: z.string(),
  fileModifiedAt: z.number().nullable(),
  fileCreatedAt: z.number().optional(),
  tokensByModel: protoSafeRecord(z.string(), fullTokenCountsSchema),
  messageTimestamps: z.array(z.string()),
  diffStats: diffStatsSchema.nullable(),
});
export type OpencodeSessionRecord = z.infer<typeof opencodeSessionRecordSchema>;

const opencodeMessageRecordSchema = z.object({
  t: z.literal(OpencodeMaterializedRecordKind.Message),
  role: z.enum(["human", "assistant", "system"]),
  timestamp: z.string().nullable(),
  text: z.string().nullable(),
  model: z.string().nullable().optional(),
  tokens: messageTokenCountsSchema.optional(),
  isThinking: z.boolean().optional(),
  isSynthetic: z.boolean().optional(),
});
export type OpencodeMessageRecord = z.infer<typeof opencodeMessageRecordSchema>;

const opencodeToolUseRecordSchema = z.object({
  t: z.literal(OpencodeMaterializedRecordKind.ToolUse),
  name: z.string(),
  timestamp: z.string().nullable(),
  input: z.unknown().optional(),
  output: z.unknown().optional(),
  outputFootprintTokens: z.number().optional(),
  isError: z.boolean().optional(),
  diffDelta: z.object({ add: z.number(), del: z.number() }).optional(),
});
export type OpencodeToolUseRecord = z.infer<typeof opencodeToolUseRecordSchema>;

const opencodeTokenRecordSchema = z.object({
  t: z.literal(OpencodeMaterializedRecordKind.Token),
  timestamp: z.string(),
  model: z.string(),
  input: z.number(),
  output: z.number(),
  cacheRead: z.number(),
  cacheWrite: z.number(),
});
export type OpencodeTokenRecord = z.infer<typeof opencodeTokenRecordSchema>;

const opencodeApiErrorRecordSchema = z.object({
  t: z.literal(OpencodeMaterializedRecordKind.ApiError),
  type: z.string().nullable().optional(),
  message: z.string().nullable().optional(),
  timestamp: z.string().nullable(),
});
export type OpencodeApiErrorRecord = z.infer<
  typeof opencodeApiErrorRecordSchema
>;

const opencodeToolErrorRecordSchema = z.object({
  t: z.literal(OpencodeMaterializedRecordKind.ToolError),
  content: z.string().nullable().optional(),
  timestamp: z.string().nullable(),
});
export type OpencodeToolErrorRecord = z.infer<
  typeof opencodeToolErrorRecordSchema
>;

const opencodeTurnDurationRecordSchema = z.object({
  t: z.literal(OpencodeMaterializedRecordKind.TurnDuration),
  durationMs: z.number(),
  timestamp: z.string().nullable(),
});
export type OpencodeTurnDurationRecord = z.infer<
  typeof opencodeTurnDurationRecordSchema
>;

export const opencodeMaterializedRecordSchema = z.discriminatedUnion("t", [
  opencodeSessionRecordSchema,
  opencodeMessageRecordSchema,
  opencodeToolUseRecordSchema,
  opencodeTokenRecordSchema,
  opencodeApiErrorRecordSchema,
  opencodeToolErrorRecordSchema,
  opencodeTurnDurationRecordSchema,
]);
export type OpencodeMaterializedRecord = z.infer<
  typeof opencodeMaterializedRecordSchema
>;

function withDefined<T extends Record<string, unknown>>(record: T): T {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (value !== undefined) {
      out[key] = value;
    }
  }
  return out as T;
}

export function buildOpencodeSessionRecord(input: {
  sessionId: string;
  name: string;
  cwd: string | null;
  model: string | null;
  version: string | null;
  slug: string | null;
  startedAt: string | null;
  endedAt: string | null;
  userMessages: number;
  assistantMessages: number;
  thinkingBlockCount: number;
  permissionMode: string | null;
  entrypoint: string;
  fileModifiedAt: number | null;
  fileCreatedAt?: number;
  tokensByModel: OpencodeSessionRecord["tokensByModel"];
  messageTimestamps: string[];
  diffStats: NormalizedDiffStats | null;
}): OpencodeSessionRecord {
  return {
    t: OpencodeMaterializedRecordKind.Session,
    v: OPENCODE_MATERIALIZED_SCHEMA_VERSION,
    ...input,
  };
}

export function buildOpencodeMessageRecord(
  message: NormalizedMessage
): OpencodeMessageRecord {
  return withDefined({
    t: OpencodeMaterializedRecordKind.Message,
    role: message.role,
    timestamp: message.timestamp,
    text: message.text,
    model: message.model,
    tokens: message.tokens,
    isThinking: message.isThinking,
    isSynthetic: message.isSynthetic,
  });
}

export function buildOpencodeToolUseRecord(
  toolUse: NormalizedToolUse
): OpencodeToolUseRecord {
  return withDefined({
    t: OpencodeMaterializedRecordKind.ToolUse,
    name: toolUse.name,
    timestamp: toolUse.timestamp,
    input: toolUse.input,
    output: toolUse.output,
    outputFootprintTokens: toolUse.outputFootprintTokens,
    isError: toolUse.isError,
    diffDelta: toolUse.diffDelta,
  });
}

export function buildOpencodeTokenRecord(
  token: NormalizedTokenRecord
): OpencodeTokenRecord {
  return {
    t: OpencodeMaterializedRecordKind.Token,
    timestamp: token.timestamp,
    model: token.model,
    input: token.input,
    output: token.output,
    cacheRead: token.cacheRead,
    cacheWrite: token.cacheWrite,
  };
}

export function buildOpencodeApiErrorRecord(
  error: NormalizedApiError
): OpencodeApiErrorRecord {
  return withDefined({
    t: OpencodeMaterializedRecordKind.ApiError,
    type: error.type,
    message: error.message,
    timestamp: error.timestamp,
  });
}

export function buildOpencodeToolErrorRecord(
  error: NormalizedToolResultError
): OpencodeToolErrorRecord {
  return withDefined({
    t: OpencodeMaterializedRecordKind.ToolError,
    content: error.content,
    timestamp: error.timestamp,
  });
}

export function buildOpencodeTurnDurationRecord(
  turn: NormalizedTurnDuration
): OpencodeTurnDurationRecord {
  return {
    t: OpencodeMaterializedRecordKind.TurnDuration,
    durationMs: turn.durationMs,
    timestamp: turn.timestamp,
  };
}

export function parseOpencodeMaterializedLine(
  line: string
): OpencodeMaterializedRecord | null {
  const trimmed = line.trim();
  if (!trimmed) {
    return null;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    return null;
  }
  const result = opencodeMaterializedRecordSchema.safeParse(raw);
  return result.success ? result.data : null;
}

export function serializeOpencodeMaterializedRecord(
  record: OpencodeMaterializedRecord
): string {
  return JSON.stringify(record);
}
