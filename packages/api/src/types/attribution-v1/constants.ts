export const ATTRIBUTION_PROTOCOL_VERSION = 1;
export const ATTRIBUTION_SYNC_PATH = "/desktop/agent-sessions/attribution/sync";
export const ATTRIBUTION_HISTORY_PATH =
  "/desktop/agent-sessions/attribution/history";
export const ATTRIBUTION_LEGACY_HEADER = "ClosedLoop-Attribution-Protocol";
export const ATTRIBUTION_LIMITS = {
  maxPlainBytes: 524_288,
  maxEncodedBytes: 262_144,
} as const;
export const ATTRIBUTION_STAGE_INACTIVITY_MS = 24 * 60 * 60 * 1000;
export const ATTRIBUTION_UNREAD_RETENTION_MS =
  90 * ATTRIBUTION_STAGE_INACTIVITY_MS;

export const UnitKind = {
  Input: "input",
  Output: "output",
  CacheRead: "cache_read",
  CacheWrite5m: "cache_write_5m",
  CacheWrite1h: "cache_write_1h",
  CacheWriteUnknown: "cache_write_unknown",
  WebSearch: "web_search",
  RequestFee: "request_fee",
} as const;

export const RecipientKind = {
  Document: "document",
  Issue: "issue",
  Branch: "branch",
  Other: "Other",
  Unknown: "Unknown",
} as const;

export const UsageKind = {
  Own: "own",
  Carry: "carry",
  Setup: "setup",
  Unknown: "unknown",
} as const;

export const AttributionTier = {
  T0: "T0",
  T1: "T1",
  T2: "T2",
  T3: "T3",
  T4: "T4",
  Overhead: "overhead",
  Unknown: "unknown",
} as const;

export const TimeSource = {
  Request: "request",
  EarlierRecord: "earlierRecord",
  LaterRecord: "laterRecord",
  SessionStart: "sessionStart",
  Unknown: "unknown",
} as const;

export const Completeness = {
  Complete: "complete",
  Incomplete: "incomplete",
} as const;

export const Collection = {
  DailyTotals: "dailyTotals",
  Allocations: "allocations",
  Reasons: "reasons",
  Evidence: "evidence",
  Overhead: "overhead",
  Reconciliation: "reconciliation",
  LaunchClaims: "launchClaims",
  RequestPricing: "requestPricing",
  Diagnostics: "diagnostics",
} as const;

export const REQUIRED_COLLECTIONS = [
  Collection.Allocations,
  Collection.DailyTotals,
  Collection.Evidence,
  Collection.Overhead,
  Collection.Reasons,
  Collection.Reconciliation,
] as const;

export const Outcome = {
  Pending: "pending",
  ContinuePaging: "continuePaging",
  Accepted: "accepted",
  Replayed: "replayed",
  StampOnly: "stampOnly",
  Superseded: "superseded",
  HistoryDeferred: "historyDeferred",
  Error: "error",
} as const;

export const ErrorCode = {
  InvalidPage: "invalidPage",
  PageTooLarge: "pageTooLarge",
  UnsupportedMedia: "unsupportedMedia",
  UnsupportedProtocol: "unsupportedProtocol",
  DigestMismatch: "digestMismatch",
  StaleGeneration: "staleGeneration",
  EqualOrderConflict: "equalOrderConflict",
  Retry: "retry",
} as const;

export const EligibilityReason = {
  AbsentCapability: "absentCapability",
  IneligibleSync: "ineligibleSync",
  IncompleteInput: "incompleteInput",
} as const;
