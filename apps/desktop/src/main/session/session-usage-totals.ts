import { ERROR_EVENT_PATTERN } from "@repo/api/src/agent-session-events";
import {
  isSubstantiveSession,
  type SessionSubstantiveCounts,
} from "@repo/api/src/agent-session-filters";
import {
  type BillingLedger,
  billingLedger,
  normalizeBillingMode,
} from "../../shared/billing-mode.js";
import {
  type SharedAgentSessionHarnessBreakdown,
  type SharedAgentSessionListItem,
  type SharedAgentSessionUsageByModel,
  UNKNOWN_HARNESS_BUCKET,
} from "../../shared/shared-agent-sessions-contract.js";
import type { SyncedAgentSession } from "../agent-sync/agent-session-sync-contract.js";
import {
  parseNullableSessionDate,
  parseSessionDate,
} from "./session-instant.js";

export type SessionTotals = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  estimatedCost: number;
  costMeasuredMembers: number;
  costMembers: number;
};

export function sumTokenUsage(session: SyncedAgentSession): SessionTotals {
  return session.tokenUsageByModel.reduce<SessionTotals>((totals, usage) => {
    totals.inputTokens += usage.inputTokens;
    totals.outputTokens += usage.outputTokens;
    totals.cacheReadTokens += usage.cacheReadTokens;
    totals.cacheWriteTokens += usage.cacheWriteTokens;
    totals.estimatedCost += usage.estimatedCostUsd ?? 0;
    totals.costMembers += 1;
    if (Number.isFinite(usage.estimatedCostUsd)) {
      totals.costMeasuredMembers += 1;
    }
    return totals;
  }, zeroTotals());
}

export function addTotals(target: SessionTotals, next: SessionTotals): void {
  target.inputTokens += next.inputTokens;
  target.outputTokens += next.outputTokens;
  target.cacheReadTokens += next.cacheReadTokens;
  target.cacheWriteTokens += next.cacheWriteTokens;
  target.estimatedCost += next.estimatedCost;
  target.costMeasuredMembers += next.costMeasuredMembers;
  target.costMembers += next.costMembers;
}

export function zeroTotals(): SessionTotals {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    estimatedCost: 0,
    costMeasuredMembers: 0,
    costMembers: 0,
  };
}

export function countToolUseEvents(
  events: SyncedAgentSession["events"]
): number {
  return events.filter((event) => Boolean(event.toolName)).length;
}

export function sessionToolUseCount(session: SyncedAgentSession): number {
  return session.listToolUseCount ?? countToolUseEvents(session.events);
}

export function sessionErrorCount(session: SyncedAgentSession): number {
  return session.listErrorCount ?? countErrorEvents(session.events);
}

export function localSubstantiveCounts(
  session: SyncedAgentSession
): SessionSubstantiveCounts {
  const totals = sumTokenUsage(session);
  return {
    turns: session.turns ?? null,
    inputTokens: totals.inputTokens,
    outputTokens: totals.outputTokens,
    cacheReadTokens: totals.cacheReadTokens,
    cacheWriteTokens: totals.cacheWriteTokens,
    toolUseCount: sessionToolUseCount(session),
    componentInvocationCount: session.componentInvocationCount ?? null,
  };
}

export function sessionIsSubstantive(session: SyncedAgentSession): boolean {
  return isSubstantiveSession(localSubstantiveCounts(session));
}

export function addSessionToHarnessBreakdown(
  byHarness: Map<string, SharedAgentSessionHarnessBreakdown>,
  session: SyncedAgentSession,
  totals: SessionTotals
): void {
  const harness = session.harness ?? UNKNOWN_HARNESS_BUCKET;
  const summary = byHarness.get(harness) ?? {
    harness,
    sessionCount: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    estimatedCost: 0,
  };
  summary.sessionCount += 1;
  summary.inputTokens += totals.inputTokens;
  summary.outputTokens += totals.outputTokens;
  summary.cacheReadTokens += totals.cacheReadTokens;
  summary.cacheWriteTokens += totals.cacheWriteTokens;
  summary.estimatedCost += totals.estimatedCost;
  byHarness.set(harness, summary);
}

export function getOrCreateModelSummary(
  byModel: Map<string, SharedAgentSessionUsageByModel>,
  model: string
): SharedAgentSessionUsageByModel {
  const existing = byModel.get(model);
  if (existing) {
    return existing;
  }
  const created = {
    model,
    sessionCount: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    estimatedCost: 0,
  };
  byModel.set(model, created);
  return created;
}

export function getSessionLedger(session: SyncedAgentSession): BillingLedger {
  return billingLedger(normalizeBillingMode(session.billingMode));
}

export function countErrorEvents(
  events: readonly { eventType: string }[]
): number {
  return events.filter((event) => ERROR_EVENT_PATTERN.test(event.eventType))
    .length;
}

export function buildLocalSessionTimingAndUsage(
  session: SyncedAgentSession,
  totals: SessionTotals,
  updatedAt: Date,
  toolUseCount: number
): Pick<
  SharedAgentSessionListItem,
  | "agentCount"
  | "awaitingInputSince"
  | "billingMode"
  | "cacheReadTokens"
  | "cacheWriteTokens"
  | "endedAt"
  | "errorCount"
  | "estimatedCost"
  | "inputTokens"
  | "lastSyncedAt"
  | "outputTokens"
  | "recordUpdatedAt"
  | "startedAt"
  | "toolUseCount"
  | "componentInvocationCount"
  | "createdAt"
  | "updatedAt"
> {
  return {
    ...(session.createdAt ? { createdAt: session.createdAt } : {}),
    startedAt: parseSessionDate(session.startedAt),
    updatedAt,
    recordUpdatedAt: updatedAt,
    lastSyncedAt: updatedAt,
    endedAt: parseNullableSessionDate(session.endedAt),
    awaitingInputSince: parseNullableSessionDate(session.awaitingInputSince),
    inputTokens: totals.inputTokens,
    outputTokens: totals.outputTokens,
    cacheReadTokens: totals.cacheReadTokens,
    cacheWriteTokens: totals.cacheWriteTokens,
    estimatedCost: totals.estimatedCost,
    billingMode: session.billingMode ?? null,
    agentCount: session.listAgentCount ?? session.agents.length,
    toolUseCount,
    componentInvocationCount: session.componentInvocationCount ?? 0,
    errorCount: sessionErrorCount(session),
  };
}

export function totalsCostMeasured(totals: SessionTotals): boolean {
  return (
    totals.costMembers > 0 && totals.costMeasuredMembers === totals.costMembers
  );
}
