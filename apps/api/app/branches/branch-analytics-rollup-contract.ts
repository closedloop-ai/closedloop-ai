import type { TransactionClient } from "@repo/database";

export const BranchAnalyticsRollupReadStatus = {
  Available: "available",
  Unavailable: "unavailable",
} as const;
export type BranchAnalyticsRollupReadStatus =
  (typeof BranchAnalyticsRollupReadStatus)[keyof typeof BranchAnalyticsRollupReadStatus];

export const BranchAnalyticsRollupState = {
  Pending: "pending",
  Fresh: "fresh",
  Stale: "stale",
  Error: "error",
} as const;
export type BranchAnalyticsRollupState =
  (typeof BranchAnalyticsRollupState)[keyof typeof BranchAnalyticsRollupState];

export const BranchAnalyticsRollupUnavailableReason = {
  Missing: "missing",
  BackfillIncomplete: "backfill_incomplete",
  SessionRowsMissing: "session_rows_missing",
  StateError: "state_error",
  StaleClock: "stale_clock",
  LagUnknown: "lag_unknown",
  LagExceeded: "lag_exceeded",
  DateWindowUnsupported: "date_window_unsupported",
} as const;
export type BranchAnalyticsRollupUnavailableReason =
  (typeof BranchAnalyticsRollupUnavailableReason)[keyof typeof BranchAnalyticsRollupUnavailableReason];

export const BranchAnalyticsRollupFailureCategory = {
  PrismaCodePrefix: "prisma_",
  SqlStatePrefix: "sqlstate_",
  Unknown: "unknown",
} as const;
export type BranchAnalyticsRollupFailureCategory =
  | typeof BranchAnalyticsRollupFailureCategory.Unknown
  | `${typeof BranchAnalyticsRollupFailureCategory.PrismaCodePrefix}${string}`
  | `${typeof BranchAnalyticsRollupFailureCategory.SqlStatePrefix}${string}`;

export const BRANCH_ANALYTICS_ROLLUP_LAG_CEILING_MS = 15 * 60 * 1000;
export const BRANCH_ANALYTICS_ROLLUP_MAX_STALENESS_MS =
  BRANCH_ANALYTICS_ROLLUP_LAG_CEILING_MS;
export const BRANCH_ANALYTICS_ROLLUP_RECEIVE_OVERLAP_MS = 15 * 60 * 1000;
export const BRANCH_ANALYTICS_ROLLUP_DUE_INTERVAL_MS = 4 * 60 * 1000;
export const BRANCH_ANALYTICS_ROLLUP_SOURCE =
  "agent_session_token_events_daily" as const;
export const BRANCH_ANALYTICS_ROLLUP_LEGACY_SOURCES = [
  "agent_session_token_events",
] as const;

export type BranchAnalyticsRollupReadClient = Pick<
  TransactionClient,
  "$queryRaw"
>;
export type BranchAnalyticsRollupWriteClient = Pick<
  TransactionClient,
  "$executeRaw" | "$queryRaw"
>;

export type BranchAnalyticsRollupDateWindow = {
  startDate?: Date;
  endDate?: Date;
};

export type BranchAnalyticsRollupReadResult =
  | {
      status: typeof BranchAnalyticsRollupReadStatus.Available;
      rows: BranchAnalyticsRollupAggregateRow[];
    }
  | {
      status: typeof BranchAnalyticsRollupReadStatus.Unavailable;
      reason: BranchAnalyticsRollupUnavailableReason;
      state?: BranchAnalyticsRollupStateRow;
    };

export type BranchAnalyticsRollupAggregateRow = {
  agentSessionId: string;
  sumInputTokens: bigint | number | { toString(): string } | null;
  sumOutputTokens: bigint | number | { toString(): string } | null;
  sumCacheReadTokens: bigint | number | { toString(): string } | null;
  sumCacheWriteTokens: bigint | number | { toString(): string } | null;
  sumEstimatedCost: { toString(): string } | null;
  minInputTokens: bigint | number | { toString(): string } | null;
  minOutputTokens: bigint | number | { toString(): string } | null;
  minCacheReadTokens: bigint | number | { toString(): string } | null;
  minCacheWriteTokens: bigint | number | { toString(): string } | null;
  minEstimatedCost: { toString(): string } | number | null;
  estimatedCostCount: bigint | number | { toString(): string } | null;
  eventCount: bigint | number | { toString(): string } | null;
};

export type BranchAnalyticsRollupStateRow = {
  organizationId: string;
  state: string;
  sourceWatermarkEventCreatedAt: Date | null;
  materializedThroughEventCreatedAt: Date | null;
  asOf: Date | null;
  lagSeconds: number | bigint | null;
  backfillCompletedAt: Date | null;
};

export type BranchAnalyticsRollupSessionRefreshRow = {
  agentSessionId: string;
  needsBackfill: boolean;
};

export type BranchAnalyticsRollupIncompleteSessionRow = {
  agentSessionId: string;
};

export type BranchAnalyticsRollupSourceWatermarkRow = {
  sourceWatermarkEventCreatedAt: Date | null;
  malformedSessionCount: bigint;
  purgedRows: bigint;
};

export type BranchAnalyticsRollupOrganizationRow = {
  organizationId: string;
  asOf: Date | null;
  hasRollupState: boolean;
};

export type RefreshBranchAnalyticsRollupBatchInput = {
  organizationId: string;
  sessionLimit?: number;
  now?: Date;
};

export type RefreshDueBranchAnalyticsRollupsInput = {
  organizationLimit?: number;
  sessionLimit?: number;
  now?: Date;
};

export type RefreshBranchAnalyticsSessionRollupsInput = {
  organizationId: string;
  sessionArtifactIds: readonly string[];
  asOf: Date;
};

export type BranchAnalyticsSessionRollupRefreshSummary = {
  deletedRows: number;
  upsertedRows: number;
};

export type BranchAnalyticsRollupBatchSummary = {
  organizationId: string;
  sessionsRefreshed: number;
  deletedRows: number;
  upsertedRows: number;
  complete: boolean;
  lagSeconds: number | null;
  sourceWatermarkEventCreatedAt: Date | null;
  materializedThroughEventCreatedAt: Date | null;
};

export type BranchAnalyticsRollupDueSummary = {
  organizations: number;
  batches: number;
  sessionsRefreshed: number;
  upsertedRows: number;
  completeOrganizations: number;
  incompleteOrganizations: number;
  failedOrganizations: number;
  failureCategories: BranchAnalyticsRollupFailureCategory[];
  failures: BranchAnalyticsRollupOrganizationFailure[];
  maxLagSeconds: number | null;
  organizationLimitReached: boolean;
  budgetExhausted: boolean;
  oldestDueAsOfAgeMs: number | null;
  neverRolledUpOrganizations: number;
};

export type UpsertBranchAnalyticsRollupStateInput = {
  organizationId: string;
  state: BranchAnalyticsRollupState;
  sourceWatermarkEventCreatedAt: Date | null;
  materializedThroughEventCreatedAt: Date | null;
  asOf: Date;
  lagSeconds: number | null;
  backfillCompletedAt: Date | null;
  receivedReconciledThrough: Date | null;
};

export type BranchAnalyticsRollupOrganizationFailure = {
  organizationId: string;
  failureCategory: BranchAnalyticsRollupFailureCategory;
};

export type BranchAnalyticsRollupRefreshScanRow =
  BranchAnalyticsRollupSourceWatermarkRow & {
    sessionRefreshBatch: BranchAnalyticsRollupSessionRefreshRow[];
  };
