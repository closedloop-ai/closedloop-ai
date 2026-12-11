import type {
  TokenCostSummary,
  TokenSourceIdentity,
} from "@repo/api/src/types/token-cost-provenance";

export type BranchUsageTokenRow = {
  eventRowId?: string;
  eventFingerprint?: string;
  sessionId: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cacheWrite5mTokens: number | null;
  cacheWrite1hTokens: number | null;
  billingMode: string | null;
  createdAt: string | null;
  sessionStartedAt: string | null;
  costUsdEstimated: number | null;
  positiveCostSignal?: true;
  costMicroCents?: number;
  sourceIdentityWithheld?: true;
  sourceIdentity?: TokenSourceIdentity;
  costSummary?: TokenCostSummary;
  tokenCountsInvalid?: true;
};
