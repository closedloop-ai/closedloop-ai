import {
  classifyToolKind,
  noteTimestamp,
  safeJson,
} from "../parsing/parser-utils.js";
import type { NormalizedMessage, NormalizedToolUse } from "../types.js";
import { grokUpdateEnvelopeSchema } from "./grok-schemas.js";

const XAI_EXTENSION_METHOD = "_x.ai/session/update";
const GROK_TOOL_META_KEY = "x.ai/tool";

const GrokUpdateKind = {
  UserChunk: "user_message_chunk",
  AgentChunk: "agent_message_chunk",
  ThoughtChunk: "agent_thought_chunk",
  ToolCall: "tool_call",
  ToolCallUpdate: "tool_call_update",
  TurnCompleted: "turn_completed",
} as const;

const ToolCallStatus = { Failed: "failed" } as const;

const HOST_TURN_META_KEYS = ["hostTurn", "syntheticPrompt"] as const;
const HOST_TURN_KIND = "host_turn";

const NON_CONVERSATION_KINDS: ReadonlySet<string> = new Set([
  "plan",
  "session_info_update",
  "available_commands_update",
  "current_mode_update",
  "config_option_update",
  "usage_update",
  "git_branch_update",
  "hook_execution",
  "retry_state",
  GrokUpdateKind.TurnCompleted,
]);

export type GrokUpdatesAccumulator = {
  firstTimestamp: string | null;
  lastTimestamp: string | null;
  messages: NormalizedMessage[];
  messageTimestamps: string[];
  userMessages: number;
  assistantMessages: number;
  thinkingBlockCount: number;
  toolUses: NormalizedToolUse[];
  toolUseById: Map<string, NormalizedToolUse>;
  openChunkKind: string | null;
  promptModel: string | null;
  turnStartTimestamps: (string | null)[];
  hostTurnIndexes: Set<number>;
  turnOpen: boolean;
  totalLines: number;
  malformedLines: number;
  lastLineMalformed: boolean;
  unknownRecords: number;
};

export function createGrokUpdatesAccumulator(): GrokUpdatesAccumulator {
  return {
    firstTimestamp: null,
    lastTimestamp: null,
    messages: [],
    messageTimestamps: [],
    userMessages: 0,
    assistantMessages: 0,
    thinkingBlockCount: 0,
    toolUses: [],
    toolUseById: new Map(),
    openChunkKind: null,
    promptModel: null,
    turnStartTimestamps: [],
    hostTurnIndexes: new Set(),
    turnOpen: false,
    totalLines: 0,
    malformedLines: 0,
    lastLineMalformed: false,
    unknownRecords: 0,
  };
}

export function applyGrokUpdateLine(
  acc: GrokUpdatesAccumulator,
  line: string
): void {
  if (!line.trim()) {
    return;
  }
  acc.totalLines++;
  acc.lastLineMalformed = false;
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    acc.malformedLines++;
    acc.lastLineMalformed = true;
    return;
  }
  const parsed = grokUpdateEnvelopeSchema.safeParse(raw);
  if (!parsed.success) {
    acc.unknownRecords++;
    return;
  }
  const { method, timestamp, params } = parsed.data;
  if (params.update?.sessionUpdate === GrokUpdateKind.TurnCompleted) {
    if (method !== XAI_EXTENSION_METHOD) {
      noteTimestamp(acc, timestamp);
    }
    acc.openChunkKind = null;
    acc.turnOpen = false;
    return;
  }
  if (method === XAI_EXTENSION_METHOD || !params.update) {
    return;
  }
  const iso = noteTimestamp(acc, timestamp);
  const update: Record<string, unknown> = params.update;
  switch (update.sessionUpdate) {
    case GrokUpdateKind.UserChunk:
    case GrokUpdateKind.AgentChunk:
    case GrokUpdateKind.ThoughtChunk:
      noteTurnStart(acc, iso);
      applyChunk(acc, update, iso);
      return;
    case GrokUpdateKind.ToolCall:
      noteTurnStart(acc, iso);
      acc.openChunkKind = null;
      applyToolCall(acc, update, iso);
      return;
    case GrokUpdateKind.ToolCallUpdate:
      noteTurnStart(acc, iso);
      applyToolCallUpdate(acc, update, iso);
      return;
    default:
      if (!NON_CONVERSATION_KINDS.has(String(update.sessionUpdate))) {
        acc.unknownRecords++;
      }
      return;
  }
}

function applyChunk(
  acc: GrokUpdatesAccumulator,
  update: Record<string, unknown>,
  iso: string | null
): void {
  const kind = isHostTurn(update)
    ? HOST_TURN_KIND
    : String(update.sessionUpdate);
  const text = chunkText(update.content);
  const open = acc.messages.at(-1);
  if (acc.openChunkKind === kind && open) {
    open.text = (open.text ?? "") + (text ?? "");
    return;
  }
  acc.openChunkKind = kind;
  if (kind === HOST_TURN_KIND) {
    acc.hostTurnIndexes.add(acc.turnStartTimestamps.length - 1);
    acc.messages.push({ role: "system", timestamp: iso, text });
    return;
  }
  const isUser = kind === GrokUpdateKind.UserChunk;
  const isThinking = kind === GrokUpdateKind.ThoughtChunk;
  if (isUser) {
    acc.userMessages++;
    acc.promptModel = metaString(update._meta, "modelId") ?? acc.promptModel;
  } else if (isThinking) {
    acc.thinkingBlockCount++;
  } else {
    acc.assistantMessages++;
  }
  if (iso) {
    acc.messageTimestamps.push(iso);
  }
  acc.messages.push({
    role: isUser ? "human" : "assistant",
    timestamp: iso,
    text,
    ...(isUser
      ? {}
      : { model: metaString(update._meta, "modelId") ?? acc.promptModel }),
    ...(isThinking ? { isThinking: true } : {}),
  });
}

function applyToolCall(
  acc: GrokUpdatesAccumulator,
  update: Record<string, unknown>,
  iso: string | null
): void {
  const id = typeof update.toolCallId === "string" ? update.toolCallId : null;
  const name = toolName(update);
  const toolUse: NormalizedToolUse = {
    name,
    kind: classifyToolKind(name),
    timestamp: iso,
    input: safeJson(update.rawInput),
    ...(id ? { providerToolUseId: id } : {}),
  };
  acc.toolUses.push(toolUse);
  if (id) {
    acc.toolUseById.set(id, toolUse);
  }
}

function applyToolCallUpdate(
  acc: GrokUpdatesAccumulator,
  update: Record<string, unknown>,
  iso: string | null
): void {
  const id = typeof update.toolCallId === "string" ? update.toolCallId : null;
  const toolUse = id ? acc.toolUseById.get(id) : undefined;
  if (!toolUse) {
    return;
  }
  if (update.rawOutput !== undefined) {
    toolUse.output = safeJson(update.rawOutput);
    toolUse.resultTimestamp = iso;
  }
  if (update.status === ToolCallStatus.Failed) {
    toolUse.isError = true;
  }
}

function toolName(update: Record<string, unknown>): string {
  const identity = metaRecord(update._meta, GROK_TOOL_META_KEY);
  const fromMeta = identity && metaString(identity, "name");
  if (fromMeta) {
    return fromMeta;
  }
  return typeof update.title === "string" && update.title
    ? update.title
    : "tool";
}

function chunkText(content: unknown): string | null {
  if (content && typeof content === "object" && "text" in content) {
    const { text } = content;
    return typeof text === "string" ? text : null;
  }
  return null;
}

function metaRecord(
  meta: unknown,
  key: string
): Record<string, unknown> | null {
  if (!meta || typeof meta !== "object" || !(key in meta)) {
    return null;
  }
  const value: unknown = Reflect.get(meta, key);
  return value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null;
}

function metaString(meta: unknown, key: string): string | null {
  if (!meta || typeof meta !== "object" || !(key in meta)) {
    return null;
  }
  const value: unknown = Reflect.get(meta, key);
  return typeof value === "string" && value ? value : null;
}

function isHostTurn(update: Record<string, unknown>): boolean {
  if (update.sessionUpdate !== GrokUpdateKind.UserChunk) {
    return false;
  }
  const meta = update._meta;
  return (
    !!meta &&
    typeof meta === "object" &&
    HOST_TURN_META_KEYS.some(
      (key) => key in meta && Reflect.get(meta, key) === true
    )
  );
}

function noteTurnStart(acc: GrokUpdatesAccumulator, iso: string | null): void {
  if (!acc.turnOpen) {
    acc.turnStartTimestamps.push(iso);
    acc.turnOpen = true;
    return;
  }
  const last = acc.turnStartTimestamps.length - 1;
  if (acc.turnStartTimestamps[last] === null) {
    acc.turnStartTimestamps[last] = iso;
  }
}
