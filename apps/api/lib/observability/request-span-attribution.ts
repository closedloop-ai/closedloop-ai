import { AsyncLocalStorage } from "node:async_hooks";
import type { SpanErrorSource } from "@closedloop-ai/telemetry-contract/span";
import { parseDesktopClientAttributionHeaders } from "@repo/api/src/types/desktop-client-attribution";
import type {
  ArtifactStatus,
  DocumentType,
} from "@repo/api/src/types/document";
import type { ListQueryRefusal } from "@repo/api/src/types/list-query-expression";
import {
  ListQueryExecution,
  type ListQueryExecution as ListQueryExecutionValue,
  type ListQueryObservation,
  ListQuerySource,
  type ListQuerySource as ListQuerySourceValue,
} from "@repo/api/src/types/list-query-observability";
import type { RequestCompletedSpanAttribution } from "@repo/observability/telemetry/request-completed";
import { resolveSpanErrorType } from "@repo/observability/telemetry/span-error-cause";

const REQUEST_SPAN_ATTRIBUTION_STORAGE = Symbol.for(
  "closedloop.api.requestSpanAttributionStorage"
);

type RequestSpanAttributionState = RequestCompletedSpanAttribution & {
  listQuery?: ListQueryObservation;
  invalidListQueryCountFields?: Set<RequestListQueryCountField>;

  phaseDurationsMs?: Partial<Record<RequestPhase, number | null>>;

  sqlAttemptCount?: number;
  /** When the scope opened, on the monotonic clock: the auth phase's start. */
  requestStartMs?: number;
};

type RequestSpanAttributionStorage =
  AsyncLocalStorage<RequestSpanAttributionState>;

type RequestSpanAttributionGlobal = typeof globalThis & {
  [REQUEST_SPAN_ATTRIBUTION_STORAGE]?: RequestSpanAttributionStorage;
};

export function runWithRequestSpanAttribution<T>(handler: () => Promise<T>) {
  return requestSpanAttributionStorage().run(
    { requestStartMs: globalThis.performance.now() },
    handler
  );
}

export function recordRequestAuthenticatedIdentity(identity: {
  organizationId: string;
  userId: string;
}): void {
  const store = requestSpanAttributionStorage().getStore();
  if (!store) {
    return;
  }
  if (identity.organizationId) {
    store.organizationId = identity.organizationId;
  }
  if (identity.userId) {
    store.userId = identity.userId;
  }
}

export function recordRequestClientAttribution(headers: Headers): void {
  const store = requestSpanAttributionStorage().getStore();
  if (!store) {
    return;
  }
  const attested = parseDesktopClientAttributionHeaders(headers);
  if (attested.installationId) {
    store.installationId = attested.installationId;
  }
  if (attested.clientVersion) {
    store.clientVersion = attested.clientVersion;
  }
}

export function recordRequestArtifact(artifact: {
  type: DocumentType;
  status: ArtifactStatus;
}): void {
  const store = requestSpanAttributionStorage().getStore();
  if (!store) {
    return;
  }
  store.artifactType = artifact.type;
  store.artifactStatus = artifact.status;
}

export function recordRequestSyncBatch(batch: { batchId: string }): void {
  const store = requestSpanAttributionStorage().getStore();
  if (!store) {
    return;
  }
  store.syncBatchId = batch.batchId;
}

export function recordRequestListQuerySource(
  source: ListQuerySourceValue
): void {
  updateListQueryObservation({ source });
}

export function recordRequestListQueryExecution(
  execution: ListQueryExecutionValue
): void {
  updateListQueryObservation({ execution });
}

export function recordRequestListQueryRefusal(refusal: ListQueryRefusal): void {
  updateListQueryObservation({
    source: ListQuerySource.Canonical,
    execution: ListQueryExecution.Refused,
    refusal,
  });
}

export function recordRequestListQueryCounts(counts: {
  matchedCount: number;
  resultCount: number;
}): void {
  const store = requestSpanAttributionStorage().getStore();
  if (!store) {
    return;
  }
  const matchedCount = validatedRequestListQueryCount(
    counts.matchedCount,
    RequestListQueryCountField.Matched
  );
  const resultCount = validatedRequestListQueryCount(
    counts.resultCount,
    RequestListQueryCountField.Result
  );
  updateListQueryObservation({ matchedCount, resultCount });
}

export function getRequestListQueryLogFields(): Record<
  string,
  string | number
> {
  const store = requestSpanAttributionStorage().getStore();
  const observation = store?.listQuery;
  if (!(observation || store?.invalidListQueryCountFields?.size)) {
    return {};
  }
  return {
    ...(observation?.source === undefined
      ? {}
      : { list_query_source: observation.source }),
    ...(observation?.execution === undefined
      ? {}
      : { list_query_execution: observation.execution }),
    ...(observation?.refusal === undefined
      ? {}
      : { list_query_refusal: observation.refusal }),
    ...(observation?.matchedCount === undefined
      ? {}
      : { list_query_matched_count: observation.matchedCount }),
    ...(observation?.resultCount === undefined
      ? {}
      : { list_query_result_count: observation.resultCount }),
    ...(store?.invalidListQueryCountFields?.size
      ? {
          list_query_invalid_count_fields: [
            ...store.invalidListQueryCountFields,
          ]
            .sort()
            .join(","),
        }
      : {}),
  };
}

export function recordRequestErrorCause(
  error: unknown,
  errorSource: SpanErrorSource
): void {
  const store = requestSpanAttributionStorage().getStore();
  if (!store) {
    return;
  }
  store.errorSource = errorSource;
  store.errorType = resolveSpanErrorType(error);
}

export function getRequestSpanAttribution():
  | RequestCompletedSpanAttribution
  | undefined {
  const store = requestSpanAttributionStorage().getStore();
  if (!store) {
    return undefined;
  }
  const {
    invalidListQueryCountFields: _invalidListQueryCountFields,
    listQuery: _listQuery,
    phaseDurationsMs: _phaseDurationsMs,
    requestStartMs: _requestStartMs,
    sqlAttemptCount: _sqlAttemptCount,
    ...attribution
  } = store;
  return attribution;
}

function updateListQueryObservation(update: ListQueryObservation): void {
  const store = requestSpanAttributionStorage().getStore();
  if (!store) {
    return;
  }
  store.listQuery = { ...store.listQuery, ...update };
}

function requestSpanAttributionStorage(): RequestSpanAttributionStorage {
  const scope = globalThis as RequestSpanAttributionGlobal;
  const existing = scope[REQUEST_SPAN_ATTRIBUTION_STORAGE];
  if (existing) {
    return existing;
  }
  const created: RequestSpanAttributionStorage = new AsyncLocalStorage();
  scope[REQUEST_SPAN_ATTRIBUTION_STORAGE] = created;
  return created;
}

function isTelemetryCount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

const RequestListQueryCountField = {
  Matched: "matched",
  Result: "result",
} as const;

type RequestListQueryCountField =
  (typeof RequestListQueryCountField)[keyof typeof RequestListQueryCountField];

function validatedRequestListQueryCount(
  value: number,
  field: RequestListQueryCountField
): number | undefined {
  if (isTelemetryCount(value)) {
    return value;
  }
  const store = requestSpanAttributionStorage().getStore();
  if (store) {
    store.invalidListQueryCountFields ??= new Set();
    store.invalidListQueryCountFields.add(field);
  }
  return undefined;
}

export async function timeRequestPhase<T>(
  phase: RequestPhase,
  run: () => Promise<T>
): Promise<T> {
  const startMs = globalThis.performance.now();
  try {
    return await run();
  } finally {
    recordRequestPhaseDuration(phase, globalThis.performance.now() - startMs);
  }
}

export function getRequestPhaseDurationLogFields(): Record<
  string,
  string | number
> {
  const store = requestSpanAttributionStorage().getStore();
  const durations = store?.phaseDurationsMs;
  if (!(store && durations)) {
    return {};
  }
  const fields: Record<string, string | number> = {};
  const invalid: RequestPhase[] = [];
  for (const phase of Object.values(RequestPhase)) {
    const total = durations[phase];
    if (total === null) {
      invalid.push(phase);
    } else if (total !== undefined) {
      // Floored, not rounded like `duration_ms`, so phases that run one after
      // another can never sum past the request's own rounded duration.
      fields[REQUEST_PHASE_DURATION_FIELD[phase]] = Math.floor(total);
    }
  }
  if (invalid.length > 0) {
    fields.invalid_duration_fields = invalid.join(",");
  }
  if (store.sqlAttemptCount !== undefined) {
    fields.sql_attempt_count = store.sqlAttemptCount;
  }
  return fields;
}

export const RequestPhase = {
  Sql: "sql",
  Hydration: "hydration",
  Auth: "auth",
  Snapshot: "snapshot",
  MetricFacts: "metricFacts",
  AttributedSessionCost: "attributedSessionCost",
  Pensero: "pensero",
  Projection: "projection",
  Serialization: "serialization",
} as const;

export type RequestPhase = (typeof RequestPhase)[keyof typeof RequestPhase];

const REQUEST_PHASE_DURATION_FIELD = {
  [RequestPhase.Sql]: "sql_duration_ms",
  [RequestPhase.Hydration]: "hydration_duration_ms",
  [RequestPhase.Auth]: "auth_duration_ms",
  [RequestPhase.Snapshot]: "snapshot_duration_ms",
  [RequestPhase.MetricFacts]: "metric_facts_duration_ms",
  [RequestPhase.AttributedSessionCost]: "attributed_session_cost_duration_ms",
  [RequestPhase.Pensero]: "pensero_duration_ms",
  [RequestPhase.Projection]: "projection_duration_ms",
  [RequestPhase.Serialization]: "serialization_duration_ms",
} as const satisfies Record<RequestPhase, string>;

function recordRequestPhaseDuration(
  phase: RequestPhase,
  durationMs: number
): void {
  const store = requestSpanAttributionStorage().getStore();
  if (!store) {
    return;
  }
  const total = store.phaseDurationsMs?.[phase];
  const known =
    total !== null && Number.isFinite(durationMs) && durationMs >= 0;
  store.phaseDurationsMs = {
    ...store.phaseDurationsMs,
    [phase]: known ? (total ?? 0) + durationMs : null,
  };
  if (phase === RequestPhase.Sql) {
    store.sqlAttemptCount = (store.sqlAttemptCount ?? 0) + 1;
  }
}

/**
 * Record the auth phase: the wrapper's time from opening the request scope to
 * calling the handler (ISS-13945). A handler calls this first; a route that
 * does not carries no `auth_duration_ms`.
 */
export function recordRequestAuthPhase(): void {
  const startMs =
    requestSpanAttributionStorage().getStore()?.requestStartMs ?? Number.NaN;
  recordRequestPhaseDuration(
    RequestPhase.Auth,
    globalThis.performance.now() - startMs
  );
}
