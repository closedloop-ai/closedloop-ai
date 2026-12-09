import type {
  ApiAdapter,
  ApiTransportFetch,
} from "@repo/app/shared/api/api-adapter";
import { ApiError } from "@repo/app/shared/api/api-error";
import {
  API_NO_RESPONSE_STATUS,
  API_TIMEOUT_ERROR_CODE,
  API_TIMEOUT_ERROR_MESSAGE,
  type ApiRequestOptions,
} from "@repo/app/shared/api/api-timeout";
import {
  CLOUD_API_FETCH_MAX_TIMEOUT_MS,
  CloudApiFetchErrorReason,
  type CloudApiFetchResult,
  DESKTOP_CLOUD_API_PLACEHOLDER_ORIGIN,
} from "../../shared/cloud-api-fetch-contract";
import type { DesktopApi } from "../types/desktop-api";

export function createDesktopCloudApiAdapter(
  desktopApi: DesktopApi
): ApiAdapter {
  return {
    resolveApiOrigin: () => DESKTOP_CLOUD_API_PLACEHOLDER_ORIGIN,
    fetch: createCloudIpcFetch(desktopApi),
    honorsAbortSignal: false,
  };
}

const NULL_BODY_STATUSES = new Set([204, 205, 304]);

function createCloudIpcFetch(desktopApi: DesktopApi): ApiTransportFetch {
  return async (
    input: RequestInfo | URL,
    init?: ApiRequestOptions
  ): Promise<Response> => {
    if (typeof input !== "string" && !(input instanceof URL)) {
      throw new TypeError(
        "The desktop cloud transport does not support Request objects; pass a URL string."
      );
    }
    if (typeof desktopApi?.cloudApiFetch !== "function") {
      throw new TypeError("The desktop cloud-API bridge is unavailable.");
    }

    let url: URL;
    try {
      url = new URL(String(input));
    } catch {
      throw new TypeError(
        `Invalid URL for the desktop cloud transport: ${String(input)}`
      );
    }
    if (url.origin !== DESKTOP_CLOUD_API_PLACEHOLDER_ORIGIN) {
      throw new TypeError(
        "The desktop cloud transport only reaches the cloud API origin; cross-origin requests are not supported."
      );
    }

    const body = init?.body;
    if (body != null && typeof body !== "string") {
      throw new TypeError(
        "The desktop cloud transport only supports string request bodies."
      );
    }

    const timeoutMs = forwardableTimeoutMs(init?.timeoutMs);
    const result: CloudApiFetchResult = await desktopApi.cloudApiFetch({
      path: `${url.pathname}${url.search}`,
      method: init?.method ?? "GET",
      headers: flattenRequestHeaders(init?.headers),
      ...(body == null ? {} : { body }),
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
    });
    return synthesizeResponse(result);
  };
}

function synthesizeResponse(result: CloudApiFetchResult): Response {
  if (result?.kind === "network-error") {
    if (result.reason === CloudApiFetchErrorReason.Timeout) {
      throw new ApiError(API_TIMEOUT_ERROR_MESSAGE, API_NO_RESPONSE_STATUS, {
        code: API_TIMEOUT_ERROR_CODE,
      });
    }
    throw new TypeError(result.message);
  }
  if (
    result?.kind !== "response" ||
    typeof result.status !== "number" ||
    typeof result.bodyText !== "string"
  ) {
    throw new TypeError("Malformed result from the desktop cloud-API bridge.");
  }
  return new Response(
    NULL_BODY_STATUSES.has(result.status) ? null : result.bodyText,
    {
      status: result.status,
      statusText: result.statusText,
      headers: result.headers,
    }
  );
}

function flattenRequestHeaders(
  headersInit: HeadersInit | undefined
): Record<string, string> {
  const flattened: Record<string, string> = {};
  if (!headersInit) {
    return flattened;
  }
  const entries =
    headersInit instanceof Headers || Array.isArray(headersInit)
      ? [...(headersInit instanceof Headers ? headersInit : headersInit)]
      : Object.entries(headersInit);
  for (const [name, value] of entries) {
    if (name.toLowerCase() !== "authorization") {
      flattened[name] = value;
    }
  }
  return flattened;
}

function forwardableTimeoutMs(timeoutMs: number | null | undefined) {
  if (timeoutMs === null) {
    return CLOUD_API_FETCH_MAX_TIMEOUT_MS;
  }
  if (typeof timeoutMs !== "number") {
    return undefined;
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return undefined;
  }
  return Math.min(Math.ceil(timeoutMs), CLOUD_API_FETCH_MAX_TIMEOUT_MS);
}
