import { noteTimestamp as foldTimestampBounds } from "../parser-utils";
import { asRecord } from "../type-guards";
import type {
  CodexRateLimits,
  NormalizedApiError,
  NormalizedCodexTokenSnapshot,
  NormalizedDiffStats,
  NormalizedMessage,
  NormalizedPlan,
  NormalizedTokenRecord,
  NormalizedToolResultError,
  NormalizedToolUse,
  NormalizedTurnDuration,
} from "../types";
import {
  type CodexLaunchAttributionAccumulator,
  createCodexLaunchAttributionAccumulator,
} from "./codex-launch-attribution";
import type { CodexTokenDeltas } from "./codex-token-usage";

export const CODEX_FALLBACK_MODEL = "gpt-5-codex";

export const RESPONSE_ITEM_TYPES = new Set<string>([
  "message",
  "reasoning",
  "function_call",
  "function_call_output",
  "local_shell_call",
  "local_shell_call_output",
  "custom_tool_call",
  "custom_tool_call_output",
  "tool_search_call",
]);

export type Rec = Record<string, unknown>;

type ClassifyKind =
  | "session_meta"
  | "turn_context"
  | "event"
  | "response_item"
  | "auto"
  | "other";

export type Classified = {
  kind: ClassifyKind;
  p: Rec;
  ts: unknown;
};

export function asStr(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

export function readCallId(p: Rec): string | null {
  return asStr(p.call_id) ?? asStr(p.id) ?? null;
}

export function asNonNegInt(v: unknown): number | null {
  return typeof v === "number" &&
    Number.isInteger(v) &&
    Number.isFinite(v) &&
    v >= 0
    ? v
    : null;
}

export function classify(rec: unknown): Classified | null {
  const r = asRecord(rec);
  if (!r) {
    return null;
  }
  const payload = asRecord(r.payload);
  const ts =
    r.timestamp ?? r.ts ?? (payload ? payload.timestamp : undefined) ?? null;
  const t = r.type;

  if (t === "session_meta" || t === "session.created") {
    return { kind: "session_meta", p: payload ?? r, ts };
  }
  if (t === "turn_context" || t === "turn.context") {
    return { kind: "turn_context", p: payload ?? r, ts };
  }
  if (t === "event_msg" || t === "event") {
    return { kind: "event", p: payload ?? r, ts };
  }
  if (t === "response_item" || t === "response.item") {
    return { kind: "response_item", p: payload ?? r, ts };
  }

  if (payload?.type) {
    return { kind: "auto", p: payload, ts };
  }
  if (typeof t === "string" && RESPONSE_ITEM_TYPES.has(t)) {
    return { kind: "response_item", p: r, ts };
  }
  if (!t && (r.cwd || r.instructions || r.git || r.session_id || r.id)) {
    return { kind: "session_meta", p: r, ts };
  }
  if (t) {
    return { kind: "event", p: r, ts };
  }
  return { kind: "other", p: payload ?? r, ts };
}

export function extractText(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return "";
  }
  const parts: string[] = [];
  for (const b of content) {
    if (!b) {
      continue;
    }
    if (typeof b === "string") {
      parts.push(b);
      continue;
    }
    const block = asRecord(b);
    if (!block) {
      continue;
    }
    if (typeof block.text === "string") {
      parts.push(block.text);
    } else if (
      (block.type === "input_text" ||
        block.type === "output_text" ||
        block.type === "text") &&
      typeof block.text === "string"
    ) {
      parts.push(block.text);
    }
  }
  return parts.join("");
}

export type RolloutAccumulator = {
  cwd: string | null;
  model: string | null;
  version: string | null;
  gitBranch: string | null;
  firstTimestamp: string | null;
  lastTimestamp: string | null;
  lastTs: string | null;
  userMessageCount: number;
  assistantMessageCount: number;
  messageTimestamps: string[];
  toolUses: NormalizedToolUse[];
  attributionEvidence: boolean;
  mcpCallEvidence: NormalizedToolUse[];
  mcpCallEvidenceIds: Set<string>;
  callsAwaitingRequest: NormalizedToolUse[];
  candidatesAwaitingRequest: {
    outer: NormalizedToolUse;
    nested: NormalizedToolUse;
  }[];
  responsesSinceUsage: string[];
  toolCallIndex: Map<string, number>;
  completedCallIds: Set<string>;
  orphanedToolOutputs: number;
  ambiguousToolOutputs: number;
  turnDurations: NormalizedTurnDuration[];
  plans: NormalizedPlan[];
  apiErrors: NormalizedApiError[];
  thinkingBlockCount: number;
  toolResultErrors: NormalizedToolResultError[];
  previousTotals: Rec | null;
  reasoningOutputTokens: number;
  sawResponseItems: boolean;
  pendingTurnStartedAt: string | null;
  messages: NormalizedMessage[];
  tokenSeries: NormalizedTokenRecord[];
  tokenEventTimestamps: Array<string | null>;
  reasoningOutputSnapshots: number[];
  codexLastTokenUsage: NormalizedCodexTokenSnapshot[];
  deferredTokenDelta: CodexTokenDeltas | null;
  forkReplayMatching: boolean;
  replayedUsageIdentities: ReadonlySet<string> | null;
  diffStats: NormalizedDiffStats | null;
  readonly diffFiles: Set<string>;
  currentTurnModel: string | null;
  originator: string | null;
  emUserTexts: Map<string, number>;
  emUserCount: number;
  itemUserTexts: Map<string, number>;
  itemUserCount: number;
  humanMessageRefs: Array<{ msg: NormalizedMessage; raw: string }>;
  compactions: Array<{ uuid: string | null; timestamp: string | null }>;
  pendingCompactedEchoes: number;
  modelContextWindow: number | null;
  codexRateLimits: CodexRateLimits | null;
  malformedRateLimits: number;
  forkedFromId: string | null;
  launchAttribution: CodexLaunchAttributionAccumulator;
};

export function createAccumulator(
  options: {
    replayedUsageIdentities?: ReadonlySet<string>;
    attributionEvidence?: boolean;
  } = {}
): RolloutAccumulator {
  return {
    attributionEvidence: options.attributionEvidence ?? true,
    cwd: null,
    model: null,
    version: null,
    gitBranch: null,
    firstTimestamp: null,
    lastTimestamp: null,
    lastTs: null,
    userMessageCount: 0,
    assistantMessageCount: 0,
    messageTimestamps: [],
    toolUses: [],
    mcpCallEvidence: [],
    mcpCallEvidenceIds: new Set<string>(),
    callsAwaitingRequest: [],
    candidatesAwaitingRequest: [],
    responsesSinceUsage: [],
    toolCallIndex: new Map<string, number>(),
    completedCallIds: new Set<string>(),
    orphanedToolOutputs: 0,
    ambiguousToolOutputs: 0,
    turnDurations: [],
    plans: [],
    apiErrors: [],
    thinkingBlockCount: 0,
    toolResultErrors: [],
    previousTotals: null,
    reasoningOutputTokens: 0,
    sawResponseItems: false,
    pendingTurnStartedAt: null,
    messages: [],
    tokenSeries: [],
    tokenEventTimestamps: [],
    reasoningOutputSnapshots: [],
    codexLastTokenUsage: [],
    deferredTokenDelta: null,
    forkReplayMatching: options.replayedUsageIdentities != null,
    replayedUsageIdentities: options.replayedUsageIdentities ?? null,
    diffStats: null,
    diffFiles: new Set<string>(),
    currentTurnModel: null,
    originator: null,
    emUserTexts: new Map<string, number>(),
    emUserCount: 0,
    itemUserTexts: new Map<string, number>(),
    itemUserCount: 0,
    humanMessageRefs: [],
    compactions: [],
    pendingCompactedEchoes: 0,
    modelContextWindow: null,
    codexRateLimits: null,
    malformedRateLimits: 0,
    forkedFromId: null,
    launchAttribution: createCodexLaunchAttributionAccumulator(),
  };
}

export type RolloutHandler = (
  acc: RolloutAccumulator,
  p: Rec,
  iso: string | null,
  explicitIso: string | null
) => void;

export function noteTimestamp(
  acc: RolloutAccumulator,
  raw: unknown
): string | null {
  const iso = foldTimestampBounds(acc, raw);
  if (iso) {
    acc.lastTs = iso;
  }
  return iso;
}
