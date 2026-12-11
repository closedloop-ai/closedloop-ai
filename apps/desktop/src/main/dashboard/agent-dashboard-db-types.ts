import type { CacheWriteTtl } from "@repo/lib/harness/types";
import type { Harness, NormalizedSession } from "../collectors/types.js";
import type {
  WriteDispatchProbe,
  WriteQueueCancelOutcome,
} from "../database/write-queue.js";
import type { ParsePolicy } from "../parse-policy/parse-policy.js";

export type HookData = {
  session_id?: string;
  cwd?: string;
  model?: string;
  transcript_path?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown> | null;
  source?: string;
  stop_reason?: string;
  message?: string;
  agent_type?: string;
  subagent_type?: string;
  prompt?: string;
  description?: string;
  session_name?: string;
  [key: string]: unknown;
};

export type HookHarness = "claude";

export type TokenUsageCounts = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cacheWriteTtl?: CacheWriteTtl;
  inferred?: boolean;
};

export type TokenUsageRow = {
  sessionId: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cacheWrite5mTokens?: number | null;
  cacheWrite1hTokens?: number | null;
  estimatedCostUsd?: number;
};

export type ImportResult = {
  skipped: boolean;
  reactivated: boolean;
  failed?: boolean;
  incomplete?: boolean;
  sessionDataChanged?: boolean;
  sealed?: boolean;
  createdAtChanged?: boolean;
  failedGroups?: readonly string[];
  unchanged?: boolean;
};

export type Importer = {
  importSession(
    session: NormalizedSession,
    harness: Harness,
    parsePolicy?: ParsePolicy
  ): ImportResult | Promise<ImportResult>;
  cancelInFlightWrite?(
    sessionId: string,
    reason?: Error
  ): WriteQueueCancelOutcome | Promise<WriteQueueCancelOutcome>;
  hasUndispatchedWrite?(
    sessionId: string
  ): WriteDispatchProbe | Promise<WriteDispatchProbe>;
};

export function isDurableImportProgress(result: ImportResult): boolean {
  return !(result.failed || (result.skipped && !result.reactivated));
}

export function isUnlandedImportOffer(result: ImportResult): boolean {
  if (result.unchanged === true) {
    return false;
  }
  return result.incomplete === true || !isDurableImportProgress(result);
}
