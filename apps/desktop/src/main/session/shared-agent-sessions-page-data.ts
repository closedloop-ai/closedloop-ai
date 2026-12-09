import {
  AgentSessionComparisonMode,
  type AgentSessionUsageComparison,
} from "@repo/api/src/types/agent-session-usage-comparison";
import { sumSessionTokenCounters } from "@repo/api/src/utils/session-token-total";
import {
  foldUsageComparison,
  resolvePriorUsageWindow,
  type UsageComparisonWindow,
} from "@repo/api/src/utils/session-usage-comparison";
import { isReadCancelledError } from "../../shared/read-cancellation-contract.js";
import type {
  SharedAgentSessionsListRequest,
  SharedAgentSessionsPageDataResponse,
  SharedAgentSessionUsageSummary,
} from "../../shared/shared-agent-sessions-contract.js";
import { emptySharedAgentSessionsPageDataResponse } from "../../shared/shared-agent-sessions-contract.js";
import { isTransientDbHostError } from "../../shared/transient-db-host-error.js";
import type { AgentSessionSyncSource } from "../agent-sync/agent-session-sync-source.js";
import { SESSION_COMPACT_FILTER_VERSION } from "../agent-sync/session-compact-filter-capabilities.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import {
  type GetSharedAgentSessionsOptions,
  getSharedAgentSessions,
  getSharedAgentSessionUsage,
} from "./shared-agent-sessions-api.js";
import { applyFacetScopedCounts } from "./shared-agent-sessions-facet-usage.js";

export async function getSharedAgentSessionsPageData(
  source: AgentSessionSyncSource | null | undefined,
  request: SharedAgentSessionsListRequest = {},
  options: GetSharedAgentSessionsOptions = {},
  listReader?: () => Promise<Awaited<ReturnType<typeof getSharedAgentSessions>>>
): Promise<SharedAgentSessionsPageDataResponse> {
  if (!source) {
    return emptySharedAgentSessionsPageDataResponse();
  }

  let revision = await readSessionStoreRevision(source);
  if (revision === null) {
    return readPageDataOnce(source, request, options, listReader);
  }
  let remainingRetries = 2;
  while (true) {
    const page = await readPageDataOnce(source, request, options, listReader);
    const nextRevision = await readSessionStoreRevision(source);
    if (nextRevision === revision) {
      return page;
    }
    if (nextRevision === null || remainingRetries === 0) {
      return page;
    }
    remainingRetries -= 1;
    revision = nextRevision;
  }
}

async function readPageDataOnce(
  source: AgentSessionSyncSource,
  request: SharedAgentSessionsListRequest,
  options: GetSharedAgentSessionsOptions,
  listReader?: () => Promise<Awaited<ReturnType<typeof getSharedAgentSessions>>>
): Promise<SharedAgentSessionsPageDataResponse> {
  const prior = priorUsageRead(source, request);
  const [listResult, usageResult, priorResult] = await Promise.allSettled([
    listReader?.() ?? getSharedAgentSessions(source, request, options),
    getSharedAgentSessionUsage(source, request),
    prior?.read,
  ]);
  if (listResult.status === "rejected") {
    throw listResult.reason;
  }
  if (usageResult.status === "rejected") {
    if (isReadCancelledError(usageResult.reason)) {
      throw usageResult.reason;
    }
    if (isTransientDbHostError(usageResult.reason)) {
      return {
        list: listResult.value,
        usageError: true,
        usageErrorTransient: true,
      };
    }
    return { list: listResult.value, usageError: true };
  }
  const usage = await applyFacetScopedCounts(
    usageResult.value,
    request,
    (relaxed) => getSharedAgentSessionUsage(source, relaxed)
  );
  const comparison = foldPriorUsage(prior?.window, usage, priorResult);
  return {
    list: listResult.value,
    usage: comparison === undefined ? usage : { ...usage, comparison },
  };
}

function priorUsageRead(
  source: AgentSessionSyncSource,
  request: SharedAgentSessionsListRequest
): {
  window: UsageComparisonWindow;
  read: Promise<SharedAgentSessionUsageSummary>;
} | null {
  if (request.comparison !== AgentSessionComparisonMode.Prior) {
    return null;
  }
  const window = resolvePriorUsageWindow(request.startDate, request.endDate);
  if (window === null) {
    return null;
  }
  return {
    window,
    read: getSharedAgentSessionUsage(source, { ...request, ...window }),
  };
}

function foldPriorUsage(
  window: UsageComparisonWindow | undefined,
  current: SharedAgentSessionUsageSummary,
  prior: PromiseSettledResult<SharedAgentSessionUsageSummary | undefined>
): AgentSessionUsageComparison | undefined {
  if (prior.status === "rejected") {
    if (isReadCancelledError(prior.reason)) {
      throw prior.reason;
    }
    gatewayLog.error(
      PAGE_DATA_LOG_TAG,
      JSON.stringify({
        level: "error",
        status: "error",
        message: "Sessions usage prior-period comparison failed",
        priorStartDate: window?.startDate,
        priorEndDate: window?.endDate,
        error:
          prior.reason instanceof Error
            ? prior.reason.message
            : String(prior.reason),
      })
    );
    return;
  }
  if (window === undefined || prior.value === undefined) {
    return;
  }
  return foldUsageComparison({
    priorWindow: window,
    current: { ...comparableFigures(current), mergedPrCount: null },
    prior: comparableFigures(prior.value),
    priorMergedPrCount: null,
  });
}

function comparableFigures(usage: SharedAgentSessionUsageSummary) {
  return {
    totalSessions: usage.totalSessions,
    totalTokens: sumSessionTokenCounters({
      input: usage.totalInputTokens,
      output: usage.totalOutputTokens,
      cacheRead: usage.totalCacheReadTokens,
      cacheWrite: usage.totalCacheWriteTokens,
    }),
    meteredEstimatedCost: usage.meteredEstimatedCost ?? null,
    apiEstimatedCost: usage.apiEstimatedCost,
    totalEstimatedCost: usage.totalEstimatedCost,
  };
}

async function readSessionStoreRevision(
  source: AgentSessionSyncSource
): Promise<number | null> {
  if (!source.readSessionCompactFilterCapabilities) {
    return null;
  }
  try {
    const capabilities = await source.readSessionCompactFilterCapabilities();
    const revision = capabilities.storeRevision;
    if (
      capabilities.cursor !== SESSION_COMPACT_FILTER_VERSION ||
      capabilities.usage !== SESSION_COMPACT_FILTER_VERSION ||
      !Number.isSafeInteger(revision) ||
      (revision ?? -1) < 0
    ) {
      return null;
    }
    return revision ?? null;
  } catch (error) {
    if (isTransientDbHostError(error)) {
      throw error;
    }
    return null;
  }
}

const PAGE_DATA_LOG_TAG = "sessions-page-data";
