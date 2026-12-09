export const Harness = { Claude: "claude", Codex: "codex" } as const;
export type Harness = (typeof Harness)[keyof typeof Harness];

export const RecordKind = {
  Thread: "thread",
  Context: "context",
  Call: "call",
  Result: "result",
  Usage: "usage",
  Timestamp: "timestamp",
  Compact: "compact",
  Boundary: "boundary",
  BackgroundEnd: "background_end",
  Diagnostic: "diagnostic",
} as const;

export const TokenKind = {
  Input: "input",
  CacheRead: "cache_read",
  CacheWrite5m: "cache_write_5m",
  CacheWrite1h: "cache_write_1h",
  CacheWriteUnknown: "cache_write_unknown",
  Output: "output",
  WebSearch: "web_search",
} as const;
export type TokenKind = (typeof TokenKind)[keyof typeof TokenKind];
export type Units = Partial<Record<TokenKind, number>>;

export type Position = {
  cwd?: string;
  line: number;
  ordinal?: number;
  itemWatermark?: number;
  time?: string;
};

export type ThreadRecord = Position & {
  commandLaunch?: string;
  commandParentId?: string;
  forkedFromId?: string;
  historyStart?: number;
  repository?: string;
  launchId?: string;
  launchAt?: string;
  launchParentId?: string;
  launchParentTime?: string;
  id: string;
  kind: typeof RecordKind.Thread;
  parentId?: string;
  resumed?: boolean;
  sessionId: string;
  stampAt?: number;
  stampParentId?: string;
  stampParentTime?: string;
};

export const ContextRole = {
  Assistant: "assistant",
  Human: "human",
  Handback: "handback",
  Setup: "setup",
  Summary: "summary",
  Injected: "injected",
} as const;
export type ContextRole = (typeof ContextRole)[keyof typeof ContextRole];

export const ContextOrigin = {
  ExplicitHuman: "explicit_human",
  InferredHuman: "inferred_human",
} as const;
export type ContextOrigin = (typeof ContextOrigin)[keyof typeof ContextOrigin];

export type ContextRecord = Position & {
  id?: string;
  kind: typeof RecordKind.Context;
  origin?: ContextOrigin;
  parentRecordId?: string;
  requestId?: string;
  report?: { text: string; worker: string };
  materialAnchor?: true;
  role: ContextRole;
  text: string;
  threadRef?: string;
  turnComplete?: true;
};

export type CallRecord = Position & {
  args: Record<string, unknown>;
  executionItem?: boolean;
  id: string;
  kind: typeof RecordKind.Call;
  name: string;
  nestedIn?: string;
  parentRecordId?: string;
  recordId?: string;
  requestId?: string;
};

export type ResultRecord = Position & {
  data: Record<string, unknown>;
  failed?: boolean;
  id: string;
  kind: typeof RecordKind.Result;
  parentRecordId?: string;
  recordId?: string;
  savedText?: string;
  sourceRecordId?: string;
  text: string;
};

export const UsageRole = { Compaction: "compaction" } as const;

export const UsageSource = {
  Assistant: "assistant",
  Advisor: "advisor",
  Response: "response",
  Counter: "counter",
} as const;
export type UsageSource = (typeof UsageSource)[keyof typeof UsageSource];

export type UsageRecord = Position & {
  cumulative?: Units;
  counterEvidenceKey?: string;
  measuredCounterId?: true;
  id: string;
  kind: typeof RecordKind.Usage;
  model?: string;
  ownerId?: string;
  passes?: readonly Units[];
  requestLogId?: string;
  parentRecordId?: string;
  recordId?: string;
  role?: string;
  sampledThrough?: number;
  reasoningOutputTokens?: number;
  source: UsageSource;
  tier?: string;
  speed?: string;
  serviceTier?: string;
  units: Units;
};

export type CompactRecord = Position & {
  kind: typeof RecordKind.Compact;
  logicalParent?: string;
  recordId?: string;
  responseId?: string;
  retainedIds: readonly string[];
  retainedKnown?: boolean;
};

export type BackgroundEndRecord = Position & {
  kind: typeof RecordKind.BackgroundEnd;
  path?: string;
  taskId: string;
};

export const BoundaryKind = {
  Turn: "turn",
  RequestLog: "request_log",
} as const;
export type BoundaryKind = (typeof BoundaryKind)[keyof typeof BoundaryKind];

export const DiagnosticReason = {
  MalformedJson: "malformed_json",
  MalformedRecord: "malformed_record",
  InvalidUsage: "invalid_usage",
  MissingAdvisorUsage: "missing_advisor_usage",
  UnknownMeasuredUsage: "unknown_measured_usage",
  UnknownRecord: "unknown_record",
  AmbiguousForkOwnership: "ambiguous_fork_ownership",
  UnknownNestedRecord: "unknown_nested_record",
  EncryptedReasoning: "encrypted_reasoning",
  TruncatedCompression: "truncated_compression",
} as const;
export type DiagnosticReason =
  (typeof DiagnosticReason)[keyof typeof DiagnosticReason];

export type TranscriptRecord =
  | ThreadRecord
  | ContextRecord
  | CallRecord
  | ResultRecord
  | UsageRecord
  | CompactRecord
  | BackgroundEndRecord
  | (Position & {
      kind: typeof RecordKind.Timestamp;
      assistantRequest?: string;
    })
  | (Position & {
      baseId?: string;
      boundary: BoundaryKind;
      keep?: number;
      id?: string;
      kind: typeof RecordKind.Boundary;
      retainedIds?: readonly string[];
      shape?: string;
    })
  | (Position & {
      kind: typeof RecordKind.Diagnostic;
      reason: DiagnosticReason;
      requestId?: string;
      ownerId?: string;
      model?: string;
      unfamiliarUnits?: UnfamiliarUsage[];
    });

export type UnfamiliarUsage = { name: string; count: number };
