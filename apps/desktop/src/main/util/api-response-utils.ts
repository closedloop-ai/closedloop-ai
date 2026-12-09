import type { ZodType } from "zod";
import { desktopClientAttributionHeaders } from "./desktop-client-attribution-provider.js";
import { fetchJsonAndParse } from "./fetch-json-and-parse.js";

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function stringField(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function unwrapApiEnvelope(body: unknown): unknown {
  const record = asRecord(body);
  return record.success === true ? record.data : body;
}

export function unwrapApiResultData(body: unknown): Record<string, unknown> {
  const record = asRecord(body);
  if (
    record.success === true &&
    record.data &&
    typeof record.data === "object"
  ) {
    return asRecord(record.data);
  }
  return record;
}

export function extractApiErrorMessage(body: unknown): string | null {
  const record = asRecord(body);
  if (typeof record.error === "string") {
    return record.error;
  }
  const errorRecord = asRecord(record.error);
  if (typeof errorRecord.message === "string") {
    return errorRecord.message;
  }
  return null;
}

export type SessionFetchOptions = {
  fetch?: typeof fetch;
  getAccessToken: () => Promise<string | null>;
  getApiOrigin: () => string | undefined;
  onUnauthorized?: (rejectedToken: string) => void;
};

export type SessionFetchRequestOptions = {
  headers?: Record<string, string>;
  timeoutMs?: number;
  canStillSend?: () => boolean;
  signal?: AbortSignal;
};

export const SessionRequestCredentialKind = {
  AccessToken: "access_token",
  ApiKey: "api_key",
} as const;

export type SessionRequestCredentialKind =
  (typeof SessionRequestCredentialKind)[keyof typeof SessionRequestCredentialKind];

export type SessionClApiCredential = {
  token: string;
  credentialKind: SessionRequestCredentialKind;
};

export type SessionClApiRequestOptions = {
  apiOrigin: string;
  path: string;
  method?: string;
  query?: Record<string, string | null | undefined> | URLSearchParams;
  headers?: Record<string, string>;
  body?: RequestInit["body"];
  cache?: RequestInit["cache"];
  timeoutMs: number;
  signal?: AbortSignal;
  fetch?: typeof fetch;
  credential: SessionClApiCredential;
  onUnauthorized?: (rejectedToken: string) => void;
};

const DEFAULT_SESSION_FETCH_TIMEOUT_MS = 10_000;

export async function fetchSessionJson<T>(
  options: SessionFetchOptions,
  path: string,
  schema: ZodType<T>,
  requestOptions?: SessionFetchRequestOptions
): Promise<T | null> {
  let accessToken: string | null;
  try {
    accessToken = await options.getAccessToken();
  } catch {
    return null;
  }
  const apiOrigin = options.getApiOrigin();
  if (!(accessToken && apiOrigin)) {
    return null;
  }

  return fetchJsonAndParse(path, schema, {
    apiOrigin,
    token: accessToken,
    unwrap: unwrapApiEnvelope,
    sentinel: null,
    headers: requestOptions?.headers,
    timeoutMs: requestOptions?.timeoutMs ?? DEFAULT_SESSION_FETCH_TIMEOUT_MS,
    fetchImpl: options.fetch,
  });
}

export function extractApiErrorCode(body: unknown): string | null {
  const code = asRecord(body).code;
  return typeof code === "string" ? code : null;
}

export function extractApiErrorDetailReason(body: unknown): string | null {
  const reason = asRecord(asRecord(body).details).reason;
  return typeof reason === "string" && reason.length > 0 ? reason : null;
}

export function isAbortTimeoutError(error: unknown): boolean {
  return (
    error instanceof DOMException &&
    (error.name === "TimeoutError" || error.name === "AbortError")
  );
}

export type SessionPostOutcome =
  | { kind: "response"; response: Response; accessToken: string }
  | { kind: "no_session" }
  | { kind: "no_origin" }
  | { kind: "timeout" }
  | { kind: "network_error"; error: unknown };

export function postSessionJson(
  options: SessionFetchOptions,
  path: string,
  body: unknown,
  requestOptions?: SessionFetchRequestOptions
): Promise<SessionPostOutcome> {
  return sendSessionJson(options, "POST", path, body, requestOptions);
}

export function resolveSessionPostOutcome(
  outcome: SessionPostOutcome,
  handlers: {
    onUnauthorized?: () => void;
    onTimeoutDrop: () => void;
  }
): Response | null {
  if (outcome.kind === "timeout") {
    handlers.onTimeoutDrop();
    return null;
  }
  if (outcome.kind !== "response") {
    return null;
  }
  const { response } = outcome;
  if (response.status === 401) {
    handlers.onUnauthorized?.();
    return null;
  }
  if (response.status === 404 || response.status === 405) {
    return null;
  }
  return response;
}

export function extractApiFailureEnvelopeCode(body: unknown): string | null {
  return asRecord(body).success === false ? extractApiErrorCode(body) : null;
}

export async function sendSessionClApiRequest(
  options: SessionClApiRequestOptions
): Promise<Response> {
  const response = await (options.fetch ?? fetch)(
    buildSessionClApiUrl(options.apiOrigin, options.path, options.query),
    buildSessionClApiRequestInit(options)
  );
  if (
    response.status === 401 &&
    options.credential.credentialKind ===
      SessionRequestCredentialKind.AccessToken
  ) {
    options.onUnauthorized?.(options.credential.token);
  }
  return response;
}

function buildSessionClApiRequestInit(
  options: SessionClApiRequestOptions
): RequestInit {
  const init: RequestInit = {
    method: options.method ?? "GET",
    headers: {
      ...desktopClientAttributionHeaders(),
      ...options.headers,
      Authorization: `Bearer ${options.credential.token}`,
    },
    signal: options.signal
      ? AbortSignal.any([
          options.signal,
          AbortSignal.timeout(options.timeoutMs),
        ])
      : AbortSignal.timeout(options.timeoutMs),
  };
  if (options.body !== undefined) {
    init.body = options.body;
  }
  if (options.cache !== undefined) {
    init.cache = options.cache;
  }
  return init;
}

function buildSessionClApiUrl(
  apiOrigin: string,
  path: string,
  query?: Record<string, string | null | undefined> | URLSearchParams
): URL {
  const url = new URL(path, apiOrigin);
  if (!query) {
    return url;
  }
  const entries =
    query instanceof URLSearchParams ? query.entries() : Object.entries(query);
  for (const [key, value] of entries) {
    if (value !== null && value !== undefined) {
      url.searchParams.append(key, value);
    }
  }
  return url;
}

async function sendSessionJson(
  options: SessionFetchOptions,
  method: "POST",
  path: string,
  body: unknown,
  requestOptions?: SessionFetchRequestOptions
): Promise<SessionPostOutcome> {
  let accessToken: string | null;
  try {
    accessToken = await options.getAccessToken();
  } catch {
    accessToken = null;
  }
  try {
    if (requestOptions?.canStillSend?.() === false || !accessToken) {
      return { kind: "no_session" };
    }
    const apiOrigin = options.getApiOrigin();
    if (!apiOrigin) {
      return { kind: "no_origin" };
    }
    try {
      new URL(path, apiOrigin);
    } catch {
      return { kind: "no_origin" };
    }
    const response = await sendSessionClApiRequest({
      apiOrigin,
      path,
      method,
      fetch: options.fetch,
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        ...requestOptions?.headers,
      },
      body: JSON.stringify(body),
      timeoutMs: requestOptions?.timeoutMs ?? DEFAULT_SESSION_FETCH_TIMEOUT_MS,
      signal: requestOptions?.signal,
      credential: {
        token: accessToken,
        credentialKind: SessionRequestCredentialKind.AccessToken,
      },
    });
    return { kind: "response", response, accessToken };
  } catch (error) {
    if (isAbortTimeoutError(error)) {
      return { kind: "timeout" };
    }
    return { kind: "network_error", error };
  }
}

export type BoundedResponseText = {
  text: string;
  truncated: boolean;
};

export async function readBoundedResponseText(
  response: Response,
  maxBytes: number
): Promise<BoundedResponseText> {
  const stream = response.body;
  if (!stream) {
    return { text: "", truncated: false };
  }
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let bytesRead = 0;
  try {
    let finished = false;
    while (!finished) {
      const chunk = await reader.read();
      if (chunk.done) {
        finished = true;
        text += decoder.decode();
        continue;
      }
      bytesRead += chunk.value.byteLength;
      if (bytesRead > maxBytes) {
        return { text, truncated: true };
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return { text, truncated: false };
}
