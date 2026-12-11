import type {
  SessionTraceCorrectionSource,
  SessionTracePhaseSource,
  SessionTraceThrottleSource,
} from "@repo/api/src/types/agent-session";
import { log } from "@repo/observability/log";
import {
  sessionTraceCorrectionSourceSchema,
  sessionTracePhaseSourceSchema,
  sessionTraceThrottleSourceSchema,
} from "@/lib/desktop-agent-sessions-trace-schema";
import { FixedWindowRateLimiter } from "@/lib/fixed-window-rate-limiter";
import {
  type JsonArrayIncompleteness,
  type JsonArrayIncompleteReason,
  readJsonArray,
} from "./coercion";

export const UNREADABLE_SESSION_TRACE_SOURCES_EVENT =
  "agent_session_trace_sources_unreadable";

export const UNREADABLE_SESSION_TRACE_SOURCES_WINDOW_MS = 60_000;

export const UNREADABLE_SESSION_TRACE_SOURCES_MAX_ENTRIES = 10_000;

export type UnreadableJsonArrayContext = {
  organizationId: string;
  sessionId: string;
};

type TraceSourceRecord = {
  tracePhaseSources: unknown;
  throttleSources: unknown;
  correctionSources: unknown;
};

export function readSessionTraceSources(
  record: TraceSourceRecord,
  context: UnreadableJsonArrayContext
): {
  tracePhaseSources: SessionTracePhaseSource[];
  throttleSources: SessionTraceThrottleSource[];
  correctionSources: SessionTraceCorrectionSource[];
} {
  const phases = readJsonArray<SessionTracePhaseSource>(
    record.tracePhaseSources,
    sessionTracePhaseSourceSchema
  );
  const throttles = readJsonArray<SessionTraceThrottleSource>(
    record.throttleSources,
    sessionTraceThrottleSourceSchema
  );
  const corrections = readJsonArray<SessionTraceCorrectionSource>(
    record.correctionSources,
    sessionTraceCorrectionSourceSchema
  );
  reportUnreadableJsonArrays(context, [
    { field: "tracePhaseSources", incomplete: phases.incomplete },
    { field: "throttleSources", incomplete: throttles.incomplete },
    { field: "correctionSources", incomplete: corrections.incomplete },
  ]);
  return {
    tracePhaseSources: phases.members,
    throttleSources: throttles.members,
    correctionSources: corrections.members,
  };
}

type ReadReport = {
  field: string;
  incomplete: JsonArrayIncompleteness | undefined;
};

function reportUnreadableJsonArrays(
  context: UnreadableJsonArrayContext,
  reads: readonly ReadReport[]
): void {
  const unreadable = reads.filter(
    (read): read is { field: string; incomplete: JsonArrayIncompleteness } =>
      read.incomplete !== undefined
  );
  if (unreadable.length === 0) {
    return;
  }
  const budgetKey = buildEmissionKey(
    context.organizationId,
    unreadable.map((read) => read.incomplete.reason)
  );
  if (!emissionBudget.attempt(budgetKey, Date.now())) {
    return;
  }
  log.warn(UNREADABLE_SESSION_TRACE_SOURCES_EVENT, {
    organizationId: context.organizationId,
    sessionId: context.sessionId,
    fields: unreadable.map((read) => ({
      field: read.field,
      ...read.incomplete,
    })),
  });
}

const emissionBudget = new FixedWindowRateLimiter({
  maxEntries: UNREADABLE_SESSION_TRACE_SOURCES_MAX_ENTRIES,
  maxRequests: 1,
  windowMs: UNREADABLE_SESSION_TRACE_SOURCES_WINDOW_MS,
});

export function resetUnreadableTraceSourceEmissionBudget(): void {
  emissionBudget.clear();
}

const EMISSION_KEY_DELIMITER = "|";

function buildEmissionKey(
  organizationId: string,
  reasons: readonly JsonArrayIncompleteReason[]
): string {
  const signature = [...new Set(reasons)].sort().join("+");
  return `${signature}${EMISSION_KEY_DELIMITER}${organizationId}`;
}
