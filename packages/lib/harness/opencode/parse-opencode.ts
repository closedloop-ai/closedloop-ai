import type { TranscriptEntryObserver } from "../transcript-entry-observer";
import {
  createNormalizedSession,
  Harness,
  type NormalizedApiError,
  type NormalizedMessage,
  type NormalizedSession,
  type NormalizedTokenRecord,
  type NormalizedToolResultError,
  type NormalizedToolUse,
  type NormalizedTurnDuration,
} from "../types";
import {
  OpencodeMaterializedRecordKind,
  type OpencodeSessionRecord,
  parseOpencodeMaterializedLine,
} from "./opencode-materialized-record";

export type ParseOpenCodeTranscriptOptions = {
  sessionId?: string;
  onEntries?: TranscriptEntryObserver;
  allowMissingHeader?: () => boolean;
};

type OpencodeAccumulator = {
  header: OpencodeSessionRecord | null;
  messages: NormalizedMessage[];
  toolUses: NormalizedToolUse[];
  tokenSeries: NormalizedTokenRecord[];
  apiErrors: NormalizedApiError[];
  toolResultErrors: NormalizedToolResultError[];
  turnDurations: NormalizedTurnDuration[];
};

function createAccumulator(): OpencodeAccumulator {
  return {
    header: null,
    messages: [],
    toolUses: [],
    tokenSeries: [],
    apiErrors: [],
    toolResultErrors: [],
    turnDurations: [],
  };
}

function finalize(
  acc: OpencodeAccumulator,
  sessionIdOverride: string | undefined
): NormalizedSession | null {
  const header = acc.header;
  if (!header?.startedAt) {
    return null;
  }
  return createNormalizedSession({
    sessionId: sessionIdOverride ?? header.sessionId,
    name: header.name,
    cwd: header.cwd,
    model: header.model,
    version: header.version,
    slug: header.slug,
    startedAt: header.startedAt,
    endedAt: header.endedAt ?? header.startedAt,
    userMessages: header.userMessages,
    assistantMessages: header.assistantMessages,
    thinkingBlockCount: header.thinkingBlockCount,
    permissionMode: header.permissionMode,
    entrypoint: header.entrypoint || Harness.OpenCode,
    fileModifiedAt: header.fileModifiedAt,
    ...(header.fileCreatedAt === undefined
      ? {}
      : { fileCreatedAt: header.fileCreatedAt }),
    tokensByModel: header.tokensByModel,
    messageTimestamps: header.messageTimestamps,
    diffStats: header.diffStats,
    ...parsedRecords(acc),
  });
}

function parsedRecords(acc: OpencodeAccumulator) {
  const { header: _header, ...records } = acc;
  return records;
}

function applyRecord(
  acc: OpencodeAccumulator,
  record: NonNullable<ReturnType<typeof parseOpencodeMaterializedLine>>
): void {
  switch (record.t) {
    case OpencodeMaterializedRecordKind.Session:
      acc.header ??= record;
      break;
    case OpencodeMaterializedRecordKind.Message:
      acc.messages.push({
        role: record.role,
        timestamp: record.timestamp,
        text: record.text,
        model: record.model,
        tokens: record.tokens,
        ...(record.isThinking ? { isThinking: true } : {}),
        ...(record.isSynthetic ? { isSynthetic: true } : {}),
      });
      break;
    case OpencodeMaterializedRecordKind.ToolUse:
      acc.toolUses.push({
        name: record.name,
        timestamp: record.timestamp,
        ...(record.input === undefined ? {} : { input: record.input }),
        ...(record.output === undefined ? {} : { output: record.output }),
        ...(record.outputFootprintTokens === undefined
          ? {}
          : { outputFootprintTokens: record.outputFootprintTokens }),
        ...(record.isError ? { isError: true } : {}),
        ...(record.diffDelta ? { diffDelta: record.diffDelta } : {}),
      });
      break;
    case OpencodeMaterializedRecordKind.Token:
      acc.tokenSeries.push({
        timestamp: record.timestamp,
        model: record.model,
        input: record.input,
        output: record.output,
        cacheRead: record.cacheRead,
        cacheWrite: record.cacheWrite,
      });
      break;
    case OpencodeMaterializedRecordKind.ApiError:
      acc.apiErrors.push({
        type: record.type,
        message: record.message,
        timestamp: record.timestamp,
      });
      break;
    case OpencodeMaterializedRecordKind.ToolError:
      acc.toolResultErrors.push({
        content: record.content,
        timestamp: record.timestamp,
      });
      break;
    case OpencodeMaterializedRecordKind.TurnDuration:
      acc.turnDurations.push({
        durationMs: record.durationMs,
        timestamp: record.timestamp,
      });
      break;
    default:
      break;
  }
}

export async function parseOpenCodeTranscript(
  lines: AsyncIterable<string> | Iterable<string>,
  options: ParseOpenCodeTranscriptOptions = {}
): Promise<NormalizedSession | null> {
  const acc = createAccumulator();
  for await (const line of lines) {
    const record = parseOpencodeMaterializedLine(line);
    if (record) {
      applyRecord(acc, record);
      options.onEntries?.(acc);
    }
  }
  const session = finalize(acc, options.sessionId);
  if (
    session ||
    options.sessionId === undefined ||
    !options.allowMissingHeader?.()
  ) {
    return session;
  }
  return createNormalizedSession({
    sessionId: options.sessionId,
    entrypoint: Harness.OpenCode,
    ...parsedRecords(acc),
  });
}
