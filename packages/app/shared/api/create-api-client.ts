"use client";

import type { ApiResult } from "@repo/api/src/types/common";
import {
  DEPLOYMENT_ID_HEADER,
  ORG_IDENTITY_HEADER,
} from "@repo/api/src/types/headers";
import type { AuthSnapshot } from "../auth/auth-adapter";
import type { ApiTransportFetch } from "./api-adapter";
import { ApiError } from "./api-error";
import {
  extractRawErrorMessage as getRawErrorMessage,
  parseRawErrorBody,
} from "./api-error-response";
import {
  API_NO_RESPONSE_STATUS,
  API_TIMEOUT_ERROR_CODE,
  API_TIMEOUT_ERROR_MESSAGE,
  type ApiRequestDeadline,
  type ApiRequestOptions,
  isAbortError,
  raceRequestDeadline,
  startApiRequestDeadline,
  toRequestInit,
} from "./api-timeout";
import { refreshAuthToken } from "./refresh-auth-token";
import { createDateReviver } from "./revive-with-dates";

type ResolveOrigin = () => string;
type GetToken = AuthSnapshot["getToken"];

const AUTH_TOKEN_RETRY_DELAY_MS = 100;
const AUTH_TOKEN_MAX_ATTEMPTS = 20;

const UNAUTHORIZED_STATUS = 401;

async function resolveLoadedAuthToken(
  getToken: GetToken,
  userId: string | null
): Promise<string | null> {
  let token = await getToken();
  if (token || !userId) {
    return token;
  }

  for (let attempt = 1; attempt < AUTH_TOKEN_MAX_ATTEMPTS; attempt += 1) {
    await delay(AUTH_TOKEN_RETRY_DELAY_MS);
    token = await getToken();
    if (token) {
      return token;
    }
  }

  return null;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    globalThis.setTimeout(resolve, ms);
  });
}

async function readEnvelopeBody<T>(
  response: Response,
  path: string
): Promise<T> {
  {
    const rawBody = await response.text();
    let result: ApiResult<T>;
    try {
      result = JSON.parse(rawBody, createDateReviver(path));
    } catch {
      throw new ApiError(
        response.ok
          ? "Received a malformed (non-JSON) response from the server."
          : `Request failed with status ${response.status}.`,
        response.status
      );
    }

    if (!response.ok) {
      const parsed = parseRawErrorBody(result);
      throw new ApiError(getRawErrorMessage(result), response.status, {
        code: parsed?.code,
        data: result,
        details: parsed?.details,
        timestamp: parsed?.timestamp,
      });
    }
    if (result.success === false) {
      throw new ApiError(result.error, response.status, {
        code: result.code,
        data: result,
        details: result.details,
        timestamp: result.timestamp,
      });
    }

    return result.data;
  }
}

async function readRawBody<T>(response: Response): Promise<T> {
  const body = await response.json().catch((error: unknown) => {
    if (isAbortError(error)) {
      throw error;
    }
    return null;
  });

  if (!response.ok) {
    throwApiErrorFromResponseWithBody(response, body);
  }

  return body as T;
}

async function readTextBody(response: Response): Promise<string> {
  const text = await response.text();
  if (!response.ok) {
    throwApiErrorFromResponseWithBody(response, safeParseJson(text));
  }
  return text;
}

function safeParseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function throwApiErrorFromResponseWithBody(
  response: Response,
  body: unknown
): never {
  const parsed = parseRawErrorBody(body);
  throw new ApiError(getRawErrorMessage(body), response.status, {
    code: parsed?.code,
    data: body,
    details: parsed?.details,
    timestamp: parsed?.timestamp,
  });
}

function apiRequest(
  resolveOrigin: ResolveOrigin,
  fetchImpl: ApiTransportFetch,
  path: string,
  token: string | null,
  orgId: string | null | undefined,
  deploymentId: string | null | undefined,
  options?: ApiRequestOptions
): Promise<Response> {
  const authHeaders: Record<string, string> = token
    ? { Authorization: `Bearer ${token}` }
    : {};

  if (orgId) {
    authHeaders[ORG_IDENTITY_HEADER] = orgId;
  }

  if (deploymentId) {
    authHeaders[DEPLOYMENT_ID_HEADER] = deploymentId;
  }

  return fetchImpl(`${resolveOrigin()}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...authHeaders,
      ...options?.headers,
    },
  });
}

function toApiClientError(
  error: unknown,
  deadline: ApiRequestDeadline
): unknown {
  if (error instanceof ApiError) {
    return error;
  }

  if (isAbortError(error)) {
    if (deadline.timedOut()) {
      return new ApiError(API_TIMEOUT_ERROR_MESSAGE, API_NO_RESPONSE_STATUS, {
        code: API_TIMEOUT_ERROR_CODE,
      });
    }
    return error;
  }

  return new ApiError(
    error instanceof Error ? error.message : "Network error",
    API_NO_RESPONSE_STATUS
  );
}

async function sendWithStaleTokenRetry(
  send: (token: string | null) => Promise<Response>,
  token: string | null,
  getToken: GetToken,
  deadline: ApiRequestDeadline
): Promise<Response> {
  const response = await send(token);
  if (response.status !== UNAUTHORIZED_STATUS) {
    return response;
  }

  const unauthorized = await bufferResponse(response);

  let refreshed: string | null;
  try {
    refreshed = await raceRequestDeadline(
      refreshAuthToken(getToken, token),
      deadline
    );
  } catch (error) {
    if (isAbortError(error) && deadline.timedOut()) {
      return unauthorized;
    }
    throw error;
  }

  if (refreshed === null) {
    return unauthorized;
  }
  return await send(refreshed);
}

async function bufferResponse(response: Response): Promise<Response> {
  const body = await response.text();
  return new globalThis.Response(body, {
    headers: response.headers,
    status: response.status,
    statusText: response.statusText,
  });
}

export function createApiClient({
  getToken,
  userId,
  orgId,
  deploymentId,
  honorsAbortSignal,
  waitForAuthLoaded,
  resolveApiOrigin,
  doFetch,
}: ApiClientPorts) {
  const run = async <T>(
    path: string,
    options: ApiRequestOptions | undefined,
    readBody: (response: Response, path: string) => Promise<T>
  ): Promise<T> => {
    const deadline = startApiRequestDeadline(options);
    try {
      await raceRequestDeadline(waitForAuthLoaded(), deadline);
      const token = await raceRequestDeadline(
        resolveLoadedAuthToken(getToken, userId),
        deadline
      );
      const response = await sendWithStaleTokenRetry(
        (bearer) =>
          apiRequest(
            resolveApiOrigin,
            doFetch,
            path,
            bearer,
            orgId,
            deploymentId,
            toRequestInit(options, deadline)
          ),
        token,
        getToken,
        deadline
      );
      return await readBody(response, path);
    } catch (error) {
      throw toApiClientError(error, deadline);
    } finally {
      deadline.dispose();
    }
  };

  const withBody = (
    method: string,
    data: unknown,
    options?: ApiRequestOptions
  ): ApiRequestOptions => ({
    ...options,
    method,
    body: JSON.stringify(data),
  });

  return {
    honorsAbortSignal,

    get: <T>(path: string, options?: ApiRequestOptions) =>
      run<T>(path, options, readEnvelopeBody),

    post: <T>(path: string, data: unknown, options?: ApiRequestOptions) =>
      run<T>(path, withBody("POST", data, options), readEnvelopeBody),

    put: <T>(path: string, data: unknown, options?: ApiRequestOptions) =>
      run<T>(path, withBody("PUT", data, options), readEnvelopeBody),

    patch: <T>(path: string, data: unknown, options?: ApiRequestOptions) =>
      run<T>(path, withBody("PATCH", data, options), readEnvelopeBody),

    delete: <T>(path: string, options?: ApiRequestOptions) =>
      run<T>(path, { ...options, method: "DELETE" }, readEnvelopeBody),

    getRaw: <T>(path: string, options?: ApiRequestOptions) =>
      run<T>(path, options, readRawBody),

    getText: (path: string, options?: ApiRequestOptions) =>
      run<string>(path, options, readTextBody),

    postRaw: <T>(path: string, data: unknown, options?: ApiRequestOptions) =>
      run<T>(path, withBody("POST", data, options), readRawBody),
  };
}
export type ApiClientPorts = {
  getToken: GetToken;
  userId: string | null;
  orgId: string | null;
  deploymentId: string | null | undefined;
  honorsAbortSignal: boolean;
  waitForAuthLoaded: () => Promise<void>;
  resolveApiOrigin: ResolveOrigin;
  doFetch: ApiTransportFetch;
};

export type ApiClient = ReturnType<typeof createApiClient>;
