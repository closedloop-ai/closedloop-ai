import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { OpencodeDefaultModel } from "@repo/lib/harness/synthetic-model-keys";
import {
  collectArtifacts,
  computeUnifiedDiffDelta,
  countDiffFiles,
  extractErrorMessage,
  isMeaningfulCwd,
  isSyntheticModelKey,
  noteTimestamp,
  pushTurnDuration,
  safeJson,
  truncateText,
} from "../parsing/parser-utils.js";
import {
  createNormalizedSession,
  type NormalizedApiError,
  type NormalizedMessage,
  type NormalizedSession,
  type NormalizedTokenCounts,
  type NormalizedTokenRecord,
  type NormalizedToolResultError,
  type NormalizedToolUse,
  type NormalizedTurnDuration,
} from "../types.js";
import { resolveOpencodeDiffStats } from "./opencode-diff-stats.js";
import { opencodeFileCreatedAt } from "./opencode-file-created-at.js";
import { getOpenCodeDbPath } from "./opencode-home.js";
import { opencodeMessageApiError } from "./opencode-message-error.js";
import {
  classifyOpencodeParseFailure,
  describeOpencodeParseFailure,
  type OpencodeDroppedSession,
  type OpencodeSessionLoad,
  opencodeParseFailureAbortsLoad,
  resolveSummaryColumnProbeFailure,
} from "./opencode-parse-failure.js";
import { extractOpenCodeTokenCounts } from "./opencode-token-extract.js";
import { buildTokensByModel } from "./opencode-tokens-by-model.js";
import { collectOpencodeToolUse } from "./opencode-tool-use.js";

type Row = Record<string, unknown>;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseJsonCell(value: unknown): unknown {
  return typeof value === "string" ? safeJson(value) : value;
}

function extractTokenCounts(
  raw: Record<string, unknown>,
  context: string
): NormalizedTokenCounts | null {
  return extractOpenCodeTokenCounts(raw, context);
}

function modelIdFromValue(value: unknown): string | null {
  const parsed = parseJsonCell(value);
  if (isObject(parsed)) {
    const modelID = parsed.modelID;
    const id = parsed.id;
    const name = parsed.name;
    return (
      (typeof modelID === "string" ? modelID : null) ||
      (typeof id === "string" ? id : null) ||
      (typeof name === "string" ? name : null) ||
      null
    );
  }
  return typeof parsed === "string" && parsed.length > 0 ? parsed : null;
}

function partTimestamp(partRow: Row, part: Record<string, unknown>): unknown {
  const time = isObject(part.time) ? part.time : undefined;
  return (
    time?.created ??
    time?.start ??
    partRow.time_created ??
    partRow.time_updated ??
    null
  );
}

function extractMessageTokens(
  data: Record<string, unknown>
): NormalizedTokenCounts | null {
  const raw = parseJsonCell(data.tokens);
  if (!isObject(raw)) {
    return null;
  }
  return extractTokenCounts(raw, "opencode.message_tokens");
}

type SessionAccumulator = {
  readonly sessionModel: string | null;
  cwd: string | null;
  firstTimestamp: string | null;
  lastTimestamp: string | null;
  userMessageCount: number;
  assistantMessageCount: number;
  pendingTurnStartedAt: string | null;
  thinkingBlockCount: number;
  totalAdded: number;
  totalRemoved: number;
  totalFilesChanged: number;
  readonly messageTimestamps: string[];
  readonly toolUses: NormalizedToolUse[];
  readonly turnDurations: NormalizedTurnDuration[];
  readonly apiErrors: NormalizedApiError[];
  readonly toolResultErrors: NormalizedToolResultError[];
  readonly messages: NormalizedMessage[];
  readonly tokenSeries: NormalizedTokenRecord[];
  readonly tokenSeriesMessageIds: Set<string>;
};

type MessageContext = {
  iso: string | null;
  msgModel: string | null;
  msgTokens: NormalizedTokenCounts | null;
  data: Record<string, unknown>;
  msgId: string | null;
};

type PartContext = {
  iso: string | null;
  partRow: Row;
  part: Record<string, unknown>;
};

function messageIdKey(value: unknown): string | null {
  return value == null ? null : String(value);
}

function pushMessageTokenSeries(
  acc: SessionAccumulator,
  ctx: MessageContext
): void {
  if (ctx.msgTokens && ctx.iso) {
    acc.tokenSeries.push({
      timestamp: ctx.iso,
      model: ctx.msgModel || OpencodeDefaultModel,
      input: ctx.msgTokens.input,
      output: ctx.msgTokens.output,
      cacheRead: ctx.msgTokens.cacheRead,
      cacheWrite: ctx.msgTokens.cacheWrite,
    });
    if (ctx.msgId) {
      acc.tokenSeriesMessageIds.add(ctx.msgId);
    }
  }
}

function handleUserMessage(acc: SessionAccumulator, ctx: MessageContext): void {
  acc.userMessageCount++;
  if (ctx.iso) {
    acc.pendingTurnStartedAt = ctx.iso;
  }
  const userText = extractMessageText(ctx.data);
  acc.messages.push({
    role: "human",
    timestamp: ctx.iso,
    text: truncateText(userText),
    model: ctx.msgModel,
    tokens: ctx.msgTokens ?? undefined,
    ...(ctx.msgModel && isSyntheticModelKey(ctx.msgModel)
      ? { isSynthetic: true }
      : {}),
  });
  pushMessageTokenSeries(acc, ctx);
}

function handleAssistantMessage(
  acc: SessionAccumulator,
  ctx: MessageContext
): void {
  acc.assistantMessageCount++;
  if (ctx.iso) {
    acc.messageTimestamps.push(ctx.iso);
  }
  pushTurnDuration(acc.turnDurations, acc.pendingTurnStartedAt, ctx.iso);
  acc.pendingTurnStartedAt = null;
  const assistantText = extractMessageText(ctx.data);
  acc.messages.push({
    role: "assistant",
    timestamp: ctx.iso,
    text: truncateText(assistantText),
    model: ctx.msgModel,
    tokens: ctx.msgTokens ?? undefined,
    ...(ctx.msgModel && isSyntheticModelKey(ctx.msgModel)
      ? { isSynthetic: true }
      : {}),
  });
  pushMessageTokenSeries(acc, ctx);
}

const messageRoleHandlers: Record<
  string,
  (acc: SessionAccumulator, ctx: MessageContext) => void
> = {
  user: handleUserMessage,
  human: handleUserMessage,
  assistant: handleAssistantMessage,
  ai: handleAssistantMessage,
  model: handleAssistantMessage,
};

function handleReasoningPart(acc: SessionAccumulator, ctx: PartContext): void {
  acc.thinkingBlockCount++;
  acc.messages.push({
    role: "assistant",
    timestamp: ctx.iso,
    text: null,
    model: acc.sessionModel,
    isThinking: true,
    ...(acc.sessionModel && isSyntheticModelKey(acc.sessionModel)
      ? { isSynthetic: true }
      : {}),
  });
}

function handleTextPart(acc: SessionAccumulator, ctx: PartContext): void {
  const part = ctx.part;
  const textContent =
    typeof part.text === "string"
      ? part.text
      : typeof part.content === "string"
        ? part.content
        : null;
  if (textContent) {
    acc.messages.push({
      role: "assistant",
      timestamp: ctx.iso,
      text: truncateText(textContent),
      model: acc.sessionModel,
      ...(acc.sessionModel && isSyntheticModelKey(acc.sessionModel)
        ? { isSynthetic: true }
        : {}),
    });
  }
}

function handleToolPart(acc: SessionAccumulator, ctx: PartContext): void {
  collectOpencodeToolUse(
    acc.toolUses,
    acc.toolResultErrors,
    ctx.part,
    ctx.iso || acc.firstTimestamp
  );
}

function handleErrorPart(acc: SessionAccumulator, ctx: PartContext): void {
  const errorMessage = extractErrorMessage(ctx.part);
  if (errorMessage) {
    acc.apiErrors.push({
      type: "error",
      message: errorMessage,
      timestamp: ctx.iso,
    });
  }
}

function handlePatchPart(acc: SessionAccumulator, ctx: PartContext): void {
  const part = ctx.part;
  const patchContent =
    typeof part.content === "string"
      ? part.content
      : typeof part.patch === "string"
        ? part.patch
        : typeof part.diff === "string"
          ? part.diff
          : null;
  if (patchContent) {
    const delta = computeUnifiedDiffDelta(patchContent);
    acc.totalAdded += delta.add;
    acc.totalRemoved += delta.del;
    acc.totalFilesChanged += countDiffFiles(patchContent);
    if (acc.toolUses.length > 0) {
      const lastTool = acc.toolUses.at(-1);
      if (lastTool && !lastTool.diffDelta) {
        lastTool.diffDelta = delta;
      }
    }
  }
}

function handleStepFinishPart(acc: SessionAccumulator, ctx: PartContext): void {
  const part = ctx.part;
  const messageId = messageIdKey(
    ctx.partRow.message_id ?? part.messageID ?? part.message_id
  );
  if (messageId && acc.tokenSeriesMessageIds.has(messageId)) {
    return;
  }
  const stepData = isObject(part.usage)
    ? part.usage
    : isObject(part.tokens)
      ? part.tokens
      : null;
  if (stepData && ctx.iso) {
    const stepModel =
      modelIdFromValue(part.model ?? part.modelID) ||
      acc.sessionModel ||
      OpencodeDefaultModel;
    const tokens = extractTokenCounts(stepData, "opencode.step_tokens");
    if (tokens) {
      acc.tokenSeries.push({
        timestamp: ctx.iso,
        model: stepModel,
        input: tokens.input,
        output: tokens.output,
        cacheRead: tokens.cacheRead,
        cacheWrite: tokens.cacheWrite,
      });
    }
  }
}

const partTypeHandlers: Record<
  string,
  (acc: SessionAccumulator, ctx: PartContext) => void
> = {
  reasoning: handleReasoningPart,
  text: handleTextPart,
  tool: handleToolPart,
  error: handleErrorPart,
  patch: handlePatchPart,
  "step-finish": handleStepFinishPart,
  step_finish: handleStepFinishPart,
};

function resolveMessageContext(
  acc: SessionAccumulator,
  row: Row,
  data: Record<string, unknown>
): MessageContext {
  const dataTime = isObject(data.time) ? data.time : undefined;
  const iso = noteTimestamp(
    acc,
    dataTime?.created ?? row.time_created ?? row.time_updated
  );

  const tokensObj = isObject(data.tokens)
    ? data.tokens
    : typeof data.tokens === "string"
      ? (parseJsonCell(data.tokens) as Record<string, unknown> | null)
      : null;
  const tokensModelID = isObject(tokensObj) ? tokensObj.modelID : undefined;
  const msgModel =
    modelIdFromValue(data.model ?? data.modelID ?? tokensModelID) ||
    acc.sessionModel;

  const msgTokens = extractMessageTokens(data);

  return { iso, msgModel, msgTokens, data, msgId: messageIdKey(row.id) };
}

function processMessageRows(acc: SessionAccumulator, messageRows: Row[]): void {
  for (const row of messageRows) {
    const data = parseJsonCell(row.data);
    if (!isObject(data)) {
      continue;
    }

    const ctx = resolveMessageContext(acc, row, data);
    const role =
      (typeof data.role === "string" ? data.role : null) ||
      (typeof data.type === "string" ? data.type : null) ||
      "";

    if (!acc.cwd && isObject(data.path)) {
      const dataPath = data.path;
      const pathCwd = typeof dataPath.cwd === "string" ? dataPath.cwd : null;
      const pathRoot = typeof dataPath.root === "string" ? dataPath.root : null;
      const candidate = pathCwd || pathRoot || null;
      if (isMeaningfulCwd(candidate)) {
        acc.cwd = candidate;
      }
    }

    if (Object.hasOwn(messageRoleHandlers, role)) {
      messageRoleHandlers[role](acc, ctx);
    }

    const apiError = opencodeMessageApiError(data.error, ctx.iso);
    if (apiError) {
      acc.apiErrors.push(apiError);
    }
  }
}

function processPartRows(acc: SessionAccumulator, partRows: Row[]): void {
  for (const partRow of partRows) {
    const part = parseJsonCell(partRow.data);
    if (!isObject(part)) {
      continue;
    }

    const iso = noteTimestamp(acc, partTimestamp(partRow, part));
    if (
      typeof part.type === "string" &&
      Object.hasOwn(partTypeHandlers, part.type)
    ) {
      partTypeHandlers[part.type](acc, { iso, partRow, part });
    }
  }
}

export type OpencodeSessionRowReaders = {
  readMessages: (sessionId: SessionRowId) => Row[];
  readParts: (sessionId: SessionRowId) => Row[];
};

type SessionRowId = string | number | bigint | null;

type SessionParseContext = OpencodeSessionRowReaders & {
  hasSummaryCols: boolean;
  report: (sessionId: string, message: string) => void;
  dropped: OpencodeDroppedSession[];
};

function parseSessionRow(
  sessionRow: Row,
  ctx: SessionParseContext
): NormalizedSession | null {
  const sessionId = sessionRow.id as SessionRowId;
  const messageRows = ctx.readMessages(sessionId);
  if (!Array.isArray(messageRows) || messageRows.length === 0) {
    return null;
  }

  const acc: SessionAccumulator = {
    sessionModel: modelIdFromValue(sessionRow.model),
    cwd:
      typeof sessionRow.directory === "string" &&
      isMeaningfulCwd(sessionRow.directory)
        ? sessionRow.directory
        : null,
    firstTimestamp: null,
    lastTimestamp: null,
    userMessageCount: 0,
    assistantMessageCount: 0,
    pendingTurnStartedAt: null,
    thinkingBlockCount: 0,
    totalAdded: 0,
    totalRemoved: 0,
    totalFilesChanged: 0,
    messageTimestamps: [],
    toolUses: [],
    turnDurations: [],
    apiErrors: [],
    toolResultErrors: [],
    messages: [],
    tokenSeries: [],
    tokenSeriesMessageIds: new Set(),
  };

  noteTimestamp(acc, sessionRow.time_created);
  noteTimestamp(acc, sessionRow.time_updated);

  processMessageRows(acc, messageRows);
  processPartRows(acc, ctx.readParts(sessionId));

  if (!acc.firstTimestamp) {
    return null;
  }

  const tokensByModel = buildTokensByModel(
    sessionRow,
    acc.sessionModel,
    acc.tokenSeries
  );

  const sessionIdStr = String(sessionId);
  const diffStats = resolveOpencodeDiffStats(
    sessionRow,
    ctx.hasSummaryCols,
    {
      added: acc.totalAdded,
      removed: acc.totalRemoved,
      filesChanged: acc.totalFilesChanged,
    },
    (message) => ctx.report(sessionIdStr, message)
  );

  const artifacts = collectArtifacts(acc.toolUses, acc.cwd);

  const title = typeof sessionRow.title === "string" ? sessionRow.title : null;
  const projectName = acc.cwd
    ? path.basename(acc.cwd)
    : title || `OpenCode Session ${sessionIdStr.slice(0, 8)}`;

  const version =
    typeof sessionRow.version === "string" ? sessionRow.version : null;
  const slug = typeof sessionRow.slug === "string" ? sessionRow.slug : null;
  const permissionMode =
    typeof sessionRow.permission === "string" ? sessionRow.permission : null;

  return createNormalizedSession({
    sessionId: `opencode-${sessionIdStr}`,
    name: projectName,
    cwd: acc.cwd,
    model: acc.sessionModel,
    version,
    slug,
    startedAt: acc.firstTimestamp,
    endedAt: acc.lastTimestamp || acc.firstTimestamp,
    userMessages: acc.userMessageCount,
    assistantMessages: acc.assistantMessageCount,
    tokensByModel,
    messageTimestamps: acc.messageTimestamps,
    toolUses: acc.toolUses,
    apiErrors: acc.apiErrors,
    fileModifiedAt: readFileModifiedAt(sessionRow.time_updated, (message) =>
      ctx.report(sessionIdStr, message)
    ),
    ...opencodeFileCreatedAt(
      sessionRow.time_created,
      sessionRow.time_updated,
      (message) => ctx.report(sessionIdStr, message)
    ),
    turnDurations: acc.turnDurations,
    entrypoint: "opencode",
    permissionMode,
    thinkingBlockCount: acc.thinkingBlockCount,
    toolResultErrors: acc.toolResultErrors,
    messages: acc.messages,
    tokenSeries: acc.tokenSeries,
    diffStats,
    artifacts,
  });
}

function parseSessionRowSafely(
  sessionRow: Row,
  ctx: SessionParseContext
): NormalizedSession | null {
  try {
    return parseSessionRow(sessionRow, ctx);
  } catch (error) {
    if (opencodeParseFailureAbortsLoad(classifyOpencodeParseFailure(error))) {
      throw error;
    }
    ctx.dropped.push({
      sessionId: String(sessionRow.id),
      reason: describeOpencodeParseFailure(error),
    });
    return null;
  }
}

function extractMessageText(data: Record<string, unknown>): string | null {
  const content = data.content;
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    const textParts: string[] = [];
    for (const item of content) {
      if (typeof item === "string") {
        textParts.push(item);
      } else if (
        isObject(item) &&
        item.type === "text" &&
        typeof item.text === "string"
      ) {
        textParts.push(item.text);
      }
    }
    return textParts.length > 0 ? textParts.join("\n") : null;
  }
  if (typeof data.text === "string") {
    return data.text;
  }
  return null;
}

function hasSummaryColumns(
  db: DatabaseSync,
  report: (message: string) => void
): boolean {
  let cols: Row[];
  try {
    cols = db.prepare("PRAGMA table_info(session)").all() as Row[];
  } catch (error) {
    return resolveSummaryColumnProbeFailure(error, report);
  }
  const names = new Set(cols.map((c) => c.name));
  return (
    names.has("summary_additions") &&
    names.has("summary_deletions") &&
    names.has("summary_files") &&
    names.has("summary_diffs")
  );
}

export type OpencodeSessionLink = {
  sessionId: string;
  parentId: string | null;
};

export const OpencodeParentLinkReadStatus = {
  Linked: "linked",
  Legacy: "legacy",
  Unreadable: "unreadable",
} as const;
export type OpencodeParentLinkReadStatus =
  (typeof OpencodeParentLinkReadStatus)[keyof typeof OpencodeParentLinkReadStatus];

export type OpencodeParentLinkRead =
  | {
      status: typeof OpencodeParentLinkReadStatus.Linked;
      links: OpencodeSessionLink[];
    }
  | { status: typeof OpencodeParentLinkReadStatus.Legacy }
  | {
      status: typeof OpencodeParentLinkReadStatus.Unreadable;
      error: unknown;
    };

export function readSessionParentLinks(
  dbPath: string = getOpenCodeDbPath()
): OpencodeParentLinkRead {
  if (!(dbPath && fs.existsSync(dbPath))) {
    return { status: OpencodeParentLinkReadStatus.Legacy };
  }
  let db: DatabaseSync;
  try {
    db = new DatabaseSync(dbPath);
  } catch (error) {
    return { error, status: OpencodeParentLinkReadStatus.Unreadable };
  }
  try {
    db.exec("PRAGMA busy_timeout = 1000");
    const cols = db.prepare("PRAGMA table_info(session)").all() as Row[];
    const hasParent = cols.some((c) => c.name === "parent_id");
    if (!hasParent) {
      return { status: OpencodeParentLinkReadStatus.Legacy };
    }
    const rows = db.prepare("SELECT id, parent_id FROM session").all() as Row[];
    const links: OpencodeSessionLink[] = [];
    for (const row of rows) {
      const id = row.id;
      if (id == null) {
        continue;
      }
      const parent = row.parent_id;
      links.push({
        sessionId: String(id),
        parentId: parent == null ? null : String(parent),
      });
    }
    return { links, status: OpencodeParentLinkReadStatus.Linked };
  } catch (error) {
    return { error, status: OpencodeParentLinkReadStatus.Unreadable };
  } finally {
    db.close();
  }
}

export function loadSessionParentLinksFromDb(
  dbPath: string = getOpenCodeDbPath()
): OpencodeSessionLink[] {
  const read = readSessionParentLinks(dbPath);
  return read.status === OpencodeParentLinkReadStatus.Linked ? read.links : [];
}

export type OpencodeSessionLoadOptions = {
  log?: (message: string) => void;
  logPrefix?: string;
  wrapRowReaders?: (
    readers: OpencodeSessionRowReaders
  ) => OpencodeSessionRowReaders;
};

const COLLECTOR_IMPORT_FAILED_PREFIX = "collector opencode import failed";

export function loadOpencodeSessionsFromDb(
  dbPath: string = getOpenCodeDbPath(),
  options: OpencodeSessionLoadOptions = {}
): OpencodeSessionLoad {
  const log = options.log ?? (() => undefined);
  const prefix = options.logPrefix ?? COLLECTOR_IMPORT_FAILED_PREFIX;
  const load = readSessionsFromDb(dbPath, log, prefix, options.wrapRowReaders);
  for (const drop of load.droppedSessions) {
    log(
      `${prefix}: dropped session ${drop.sessionId} from ${dbPath} (${drop.reason}); the row could not be parsed, so it is omitted from this import`
    );
  }
  return load;
}

export function loadSessionsFromDb(
  dbPath: string = getOpenCodeDbPath()
): NormalizedSession[] {
  return loadOpencodeSessionsFromDb(dbPath).sessions;
}

function readSessionsFromDb(
  dbPath: string,
  log: (message: string) => void,
  prefix: string,
  wrapRowReaders?: (
    readers: OpencodeSessionRowReaders
  ) => OpencodeSessionRowReaders
): OpencodeSessionLoad {
  if (!(dbPath && fs.existsSync(dbPath))) {
    return { sessions: [], droppedSessions: [] };
  }

  const db = new DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA busy_timeout = 1000");

    const hasSummaryCols = hasSummaryColumns(db, (message) =>
      log(`${prefix}: ${dbPath}: ${message}`)
    );

    const sessionSelect = hasSummaryCols
      ? `
        SELECT
          id,
          slug,
          directory,
          title,
          version,
          agent,
          model,
          permission,
          time_created,
          time_updated,
          tokens_input,
          tokens_output,
          tokens_reasoning,
          tokens_cache_read,
          tokens_cache_write,
          summary_additions,
          summary_deletions,
          summary_files,
          summary_diffs
        FROM session
        ORDER BY time_updated DESC, id DESC
      `
      : `
        SELECT
          id,
          slug,
          directory,
          title,
          version,
          agent,
          model,
          permission,
          time_created,
          time_updated,
          tokens_input,
          tokens_output,
          tokens_reasoning,
          tokens_cache_read,
          tokens_cache_write
        FROM session
        ORDER BY time_updated DESC, id DESC
      `;

    const sessionRows = db.prepare(sessionSelect).all() as Row[];
    const getMessages = db.prepare(`
      SELECT id, time_created, time_updated, data
      FROM message
      WHERE session_id = ?
      ORDER BY time_created ASC, id ASC
    `);
    const getParts = db.prepare(`
      SELECT id, message_id, time_created, time_updated, data
      FROM part
      WHERE session_id = ?
      ORDER BY time_created ASC, id ASC
    `);

    const readers: OpencodeSessionRowReaders = {
      readMessages: (sessionId) => getMessages.all(sessionId) as Row[],
      readParts: (sessionId) => getParts.all(sessionId) as Row[],
    };
    const ctx: SessionParseContext = {
      ...(wrapRowReaders ? wrapRowReaders(readers) : readers),
      hasSummaryCols,
      dropped: [],
      report: (sessionId, message) =>
        log(`${prefix}: session ${sessionId} in ${dbPath}: ${message}`),
    };
    const out: NormalizedSession[] = [];
    for (const row of sessionRows) {
      const session = parseSessionRowSafely(row, ctx);
      if (session) {
        out.push(session);
      }
    }
    return { sessions: out, droppedSessions: ctx.dropped };
  } finally {
    db.close();
  }
}

function readFileModifiedAt(
  cell: unknown,
  report: (message: string) => void
): number | null {
  if (cell === null || cell === undefined) {
    return null;
  }
  const value = Number(cell);
  if (value === 0) {
    return null;
  }
  if (
    !Number.isFinite(value) ||
    value < 0 ||
    Number.isNaN(new Date(value).getTime())
  ) {
    report(
      `session.time_updated ${String(cell)} is not a usable epoch; fileModifiedAt is null`
    );
    return null;
  }
  return value;
}
