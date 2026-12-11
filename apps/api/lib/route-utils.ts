import { SpanErrorSource } from "@closedloop-ai/telemetry-contract/span";
import type { OperationReceipt } from "@repo/api/src/types/attribution-evidence";
import type { ApiResult, JsonObject } from "@repo/api/src/types/common";
import { failure, success } from "@repo/api/src/types/common";
import { log } from "@repo/observability/log";
import {
  buildRequestCompletedContractAttributes,
  type RequestCompletedSpanAttribution,
} from "@repo/observability/telemetry/request-completed";

import { flushSpans, isTracingActive } from "@repo/observability/tracing/hooks";
import { waitUntil } from "@vercel/functions";
import { after, NextResponse } from "next/server";
import type { z } from "zod";
import { isStorableInt4Count } from "./int4-column-bounds";
import type { RequestErrorCode } from "./observability/request-error-code";
import {
  type RouteParams,
  toRouteTemplatePath,
} from "./observability/request-route-path";
import {
  getRequestListQueryLogFields,
  getRequestPhaseDurationLogFields,
  getRequestSpanAttribution,
  recordRequestErrorCause,
} from "./observability/request-span-attribution";

const SERVER_ERROR_STATUS_MIN = 500;

export function getBearerToken(request: Request): string | null {
  const authHeader = request.headers.get("authorization");
  return authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : null;
}

export function parseSequenceCursor(raw: string | null): number | undefined {
  if (raw === null) {
    return undefined;
  }
  const value = Number(raw);
  return isStorableInt4Count(value) ? value : undefined;
}

export type IdRouteParams<T extends string = "id"> = {
  params: Promise<{ [K in T]: string }>;
};

export type ParseBodyResult<T> =
  | { body: T; rawBody: unknown; errorResponse: null; issues?: undefined }
  | {
      body: null;
      rawBody: unknown;
      errorResponse: NextResponse<ApiResult<never>>;

      issues?: z.core.$ZodIssue[];
    };

export type ParseBodyOptions = {
  maxBytes?: number;
};

export type CappedRequestTextResult =
  | { ok: true; value: string; bytesRead: number }
  | { ok: false };

export type ParseParamsResult<T> =
  | { params: T; errorResponse: null }
  | { params: null; errorResponse: NextResponse<ApiResult<never>> };

export async function parseBody<T extends z.ZodType>(
  request: Request,
  validator: T,
  options: ParseBodyOptions = {}
): Promise<ParseBodyResult<z.infer<T>>> {
  const maxBytes = options.maxBytes ?? DEFAULT_REQUEST_MAX_BYTES;
  let bodyTextResult: CappedRequestTextResult;
  try {
    bodyTextResult = await readCappedRequestText(request, maxBytes);
  } catch (error) {
    return requestBodyReadFailureResult(error);
  }

  if (!bodyTextResult.ok) {
    logRequestBodyOverCap(request, maxBytes);
    return {
      body: null,
      rawBody: undefined,
      errorResponse: payloadTooLargeResponse("Request body too large"),
    };
  }

  const truncationError = requestBodyTruncationError(
    request,
    bodyTextResult.bytesRead
  );
  if (truncationError !== null) {
    return requestBodyReadFailureResult(truncationError);
  }

  let rawBody: unknown;
  try {
    rawBody = JSON.parse(bodyTextResult.value) as unknown;
  } catch (error) {
    return requestBodyParseFailureResult(error);
  }

  try {
    const parseResult = validator.safeParse(rawBody);

    if (!parseResult.success) {
      return {
        body: null,
        rawBody,
        errorResponse: badRequestResponse(
          formatZodErrors(parseResult.error.issues)
        ),
        issues: parseResult.error.issues,
      };
    }

    return { body: parseResult.data, rawBody, errorResponse: null };
  } catch (error) {
    return requestBodyParseFailureResult(error);
  }
}

export async function readCappedRequestText(
  request: Request,
  maxBytes: number
): Promise<CappedRequestTextResult> {
  const reader = request.body?.getReader();
  if (!reader) {
    return { ok: true, value: "", bytesRead: 0 };
  }

  const decoder = new TextDecoder();
  const chunks: string[] = [];
  let bytesRead = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      return {
        ok: true,
        value: `${chunks.join("")}${decoder.decode()}`,
        bytesRead,
      };
    }
    bytesRead += value.byteLength;
    if (bytesRead > maxBytes) {
      try {
        await reader.cancel();
      } catch (error) {
        log.error("Failed to cancel over-cap request body stream", { error });

        scheduleLogFlush();
      }
      return { ok: false };
    }
    chunks.push(decoder.decode(value, { stream: true }));
  }
}

/**
 * Parse and validate query parameters against a zod schema.
 * Returns an object with either params (on success) or errorResponse (on failure).
 *
 * @example
 * const { params, errorResponse } = parseQueryParams(request, myValidator);
 * if (errorResponse) return errorResponse;
 * // params is now typed as z.infer<typeof myValidator>
 *
 * @param request - NextRequest with searchParams
 * @param validator - Zod schema to validate against
 * @param options.errorMetadata - Reads a structured `code`/`details` off the
 *   failing issues (ISS-9477's list query refusals). Returning `undefined`
 *   keeps the plain 400, which is also the behavior when it is omitted.
 * @returns ParseParamsResult with typed params or error response
 */
export function parseQueryParams<T extends z.ZodType>(
  request: { nextUrl: { searchParams: URLSearchParams } },
  validator: T,
  options?: {
    errorMetadata?: (
      issues: readonly z.core.$ZodIssue[]
    ) => ErrorResponseMetadata | undefined;
  }
): ParseParamsResult<z.infer<T>> {
  const queryParams: Record<string, string | string[]> = Object.create(null);
  for (const key of new Set(request.nextUrl.searchParams.keys())) {
    const values = request.nextUrl.searchParams.getAll(key);
    queryParams[key] = values.length === 1 ? values[0] : values;
  }
  const parseResult = validator.safeParse(queryParams);

  if (!parseResult.success) {
    return {
      params: null,
      errorResponse: badRequestResponse(
        formatZodErrors(parseResult.error.issues),
        options?.errorMetadata?.(parseResult.error.issues)
      ),
    };
  }

  return { params: parseResult.data, errorResponse: null };
}

export function parseRepositoryRouteLimit(
  value: string | null,
  defaultLimit: number
): number {
  const parsed = value ? Number.parseInt(value, 10) : defaultLimit;
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    return Number.NaN;
  }
  return Math.min(Math.max(1, parsed), 100);
}

export function errorResponse(
  message: string,
  error: unknown,
  status = 500,
  metadata?: ErrorResponseMetadata
): NextResponse<ApiResult<never>> {
  log.error(message, { error });
  if (status >= SERVER_ERROR_STATUS_MIN) {
    recordRequestErrorCause(error, SpanErrorSource.RouteHandler);
  }
  scheduleLogFlush();
  return NextResponse.json(failure(message, metadata), { status });
}

export function badRequestResponse(
  message: string,
  metadata?: ErrorResponseMetadata
): NextResponse<ApiResult<never>> {
  return NextResponse.json(failure(message, metadata), { status: 400 });
}

export function successResponse<T>(
  data: T,
  init?: ResponseInit
): NextResponse<ApiResult<T>> {
  return NextResponse.json(success(data), init);
}

export function notFoundResponse(
  entity: string,
  metadata?: ErrorResponseMetadata
): NextResponse<ApiResult<never>> {
  return NextResponse.json(failure(`${entity} not found`, metadata), {
    status: 404,
  });
}

export function unauthorizedResponse(
  metadata?: ErrorResponseMetadata
): NextResponse<ApiResult<never>> {
  return NextResponse.json(failure("Unauthorized", metadata), { status: 401 });
}

export function forbiddenResponse(
  metadata?: ErrorResponseMetadata
): NextResponse<ApiResult<never>> {
  return NextResponse.json(failure("Forbidden", metadata), { status: 403 });
}

export function deleteResponse(
  operationReceipt?: OperationReceipt
): NextResponse<
  ApiResult<{ deleted: true; operationReceipt?: OperationReceipt }>
> {
  return NextResponse.json(
    success({
      deleted: true,
      ...(operationReceipt ? { operationReceipt } : {}),
    })
  );
}

export function payloadTooLargeResponse(
  message: string,
  metadata?: ErrorResponseMetadata
): NextResponse<ApiResult<never>> {
  return NextResponse.json(failure(message, metadata), { status: 413 });
}

export function conflictResponse(
  message: string,
  metadata?: ErrorResponseMetadata
): NextResponse<ApiResult<never>> {
  return NextResponse.json(failure(message, metadata), { status: 409 });
}

export function goneResponse(
  message: string,
  metadata?: ErrorResponseMetadata
): NextResponse<ApiResult<never>> {
  return NextResponse.json(failure(message, metadata), { status: 410 });
}

export function serviceUnavailableResponse(
  message: string,
  metadata?: ErrorResponseMetadata
): NextResponse<ApiResult<never>> {
  return NextResponse.json(failure(message, metadata), { status: 503 });
}

export function formatZodErrors(issues: z.core.$ZodIssue[]): string {
  return issues
    .map((issue) => {
      const path = issue.path.join(".");
      return path ? `${path}: ${issue.message}` : issue.message;
    })
    .join(", ");
}

export function scheduleLogFlush(): void {
  waitUntil(log.flush().catch(() => {}));
  scheduleSpanFlush();
}

export function scheduleLogFlushAfter(promise: Promise<unknown>): void {
  waitUntil(promise.finally(() => log.flush().catch(() => {})));

  scheduleSpanFlush(promise);
}

function scheduleSpanFlush(pending?: Promise<unknown>): void {
  if (!isTracingActive()) {
    return;
  }
  const flush = pending
    ? () => pending.catch(() => undefined).then(() => flushSpans())
    : () => flushSpans();
  try {
    after(flush);
  } catch {
    waitUntil(flush());
  }
}

/**
 * Emit a single `request_completed` log line for the given request/response
 * pair. Field names are the snake_case attributes the Datadog log-based
 * generators (api.requests.count, api.errors.count, api.requests.latency)
 * group on. `scheduleLogFlush()` is invoked so the log — and, via
 * `scheduleSpanFlush()`, the request's buffered spans — reach Datadog before
 * the serverless function freezes.
 *
 * ISS-5039: "a single log line" is now literal. The OTel-named contract
 * attributes ride along on this same line instead of a second
 * `request_completed.contract` line, because every deployed log call was
 * then billed twice — once through the Vercel Log Drain (`source:vercel`,
 * deleted 2026-10-21 by ISS-12796) and once through the agentless intake
 * (`source:nodejs`) — so a second line
 * cost two more billed events per request for values this line already
 * carried, and nothing queried it by name.
 *
 * The snake_case fields are spread AFTER the contract attributes so the keys
 * the metrics and monitors group on always win a collision. `duration_ms` is
 * the only overlap and both sides carry the same value.
 *
 * The `dd.trace_id`/`dd.span_id` correlation fields are NOT set here: the
 * logger stamps them onto every entry from the active span (ISS-4659).
 *
 * Call this from a `finally` block — the auth wrappers', or
 * `withRequestCompleted`'s for a route that authenticates itself (ISS-9053) —
 * so it fires whether the handler returned normally or threw.
 *
 * ISS-7217/ISS-7221/ISS-7224: the line also carries whatever the request
 * managed to attribute about itself — the tenant, the artifact, and the cause
 * of a 5xx — and a 5xx is emitted at `error` level rather than `info`, so
 * `status:error` searches and error-rate monitors see it. That attribution
 * adds fields and changes none of the snake_case ones the log-based metrics
 * group on (`path` is templated separately, ISS-12274 below).
 *
 * ISS-12168: a 4xx also carries its contract `error_code`, snake_case like the
 * fields beside it, so the per-route denial monitors can group by why a route
 * refused rather than only that it did. `readResponseErrorCode` decides it;
 * absent, the key is omitted, never `null`.
 *
 * ISS-12274: `path` is the matched route template (`/branches/:id`), built
 * from the route's resolved `routeParams`, so the `@path` tag of
 * `api.requests.count` / `api.errors.count` / `api.requests.latency.app` is
 * one series per route rather than per record id.
 *
 * ISS-13152: a route that times its phases with `timeRequestPhase` also
 * carries `sql_duration_ms`, `sql_attempt_count` and `hydration_duration_ms`;
 * a route that does not carries none of them. ISS-13945: `GET
 * /branches/analytics` carries `auth_duration_ms`, `snapshot_duration_ms`,
 * `pensero_duration_ms`, `metric_facts_duration_ms`,
 * `attributed_session_cost_duration_ms`, `projection_duration_ms` and
 * `serialization_duration_ms`, each only for a phase that ran.
 */
export function logRequestCompleted(
  request: Request,
  startMs: number,
  statusCode: number,
  errorCode: RequestErrorCode | undefined,
  routeParams: RouteParams | undefined
): void {
  const durationMs = Math.round(globalThis.performance.now() - startMs);
  const fields = {
    ...buildRequestCompletedContractAttributes({
      requestUrl: request.url,
      method: request.method,
      statusCode,
      durationMs,
      attribution: resolveRequestCompletedAttribution(statusCode),
    }),
    ...getRequestListQueryLogFields(),
    ...getRequestPhaseDurationLogFields(),
    path: toRouteTemplatePath(new URL(request.url).pathname, routeParams),
    method: request.method,
    status_code: statusCode,
    duration_ms: durationMs,
    ...(errorCode === undefined ? {} : { error_code: errorCode }),
  };
  if (statusCode >= SERVER_ERROR_STATUS_MIN) {
    log.error(REQUEST_COMPLETED_EVENT, fields);
  } else {
    log.info(REQUEST_COMPLETED_EVENT, fields);
  }
  scheduleLogFlush();
}

function resolveRequestCompletedAttribution(
  statusCode: number
): RequestCompletedSpanAttribution | undefined {
  const attribution = getRequestSpanAttribution();
  if (statusCode >= SERVER_ERROR_STATUS_MIN) {
    return {
      ...attribution,
      errorSource: attribution?.errorSource ?? SpanErrorSource.Unattributed,
    };
  }
  if (!attribution) {
    return undefined;
  }
  Reflect.deleteProperty(attribution, "errorSource");
  Reflect.deleteProperty(attribution, "errorType");
  return attribution;
}

type ErrorResponseMetadata = {
  code?: string;
  details?: JsonObject;
  timestamp?: string;
};

export function acceptedResponse<T>(data: T): NextResponse<ApiResult<T>> {
  return NextResponse.json(success(data), { status: 202 });
}

export const DEFAULT_REQUEST_MAX_BYTES = 4_194_304;

export const REQUEST_BODY_OVER_CAP_EVENT = "api.request_body_over_cap";

export function logRequestBodyOverCap(
  request: Request,
  maxBytes: number
): void {
  log.warn(REQUEST_BODY_OVER_CAP_EVENT, {
    maxBytes,
    method: request.method,
    path: safeRequestPath(request),
  });
  scheduleLogFlush();
}

function safeRequestPath(request: Request): string | undefined {
  try {
    return new URL(request.url).pathname;
  } catch {
    return undefined;
  }
}

const CONTENT_LENGTH_BYTES_PATTERN = /^\d+$/;

function requestBodyWasTruncated(request: Request, bytesRead: number): boolean {
  const contentLengthHeader = request.headers.get("content-length");
  if (
    contentLengthHeader === null ||
    !CONTENT_LENGTH_BYTES_PATTERN.test(contentLengthHeader)
  ) {
    return false;
  }
  const contentLength = Number(contentLengthHeader);
  if (!Number.isSafeInteger(contentLength)) {
    return false;
  }
  return bytesRead < contentLength;
}

class RequestBodyTruncatedError extends Error {
  name = "RequestBodyTruncatedError";

  constructor() {
    super("Request body ended before its declared Content-Length");
  }
}

export function requestBodyTruncationError(
  request: Request,
  bytesRead: number
): unknown {
  if (!requestBodyWasTruncated(request, bytesRead)) {
    return null;
  }
  return request.signal?.reason ?? new RequestBodyTruncatedError();
}

function requestBodyReadFailureResult(error: unknown): ParseBodyResult<never> {
  return {
    body: null,
    rawBody: undefined,
    errorResponse: errorResponse("Failed to read request body", error),
  };
}

function requestBodyParseFailureResult(error: unknown): ParseBodyResult<never> {
  log.error("Failed to parse request body:", { error });
  scheduleLogFlush();
  return {
    body: null,
    rawBody: undefined,
    errorResponse: NextResponse.json(failure("Invalid JSON body"), {
      status: 400,
    }),
  };
}

export const REQUEST_COMPLETED_EVENT = "request_completed";
