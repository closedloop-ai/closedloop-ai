import { gunzipSync } from "node:zlib";
import {
  SYNC_CONTENT_ENCODING_HEADER,
  SyncPayloadEncoding,
} from "@repo/api/src/types/agent-session";
import { SYNC_DECOMPRESSED_BYTE_CEILING } from "@repo/api/src/types/agent-session-sync-limits";
import type { ApiResult } from "@repo/api/src/types/common";
import { failure } from "@repo/api/src/types/common";
import { DESKTOP_SYNC_ACK_REASON_COMPUTE_TARGET_ID_INVALID } from "@repo/api/src/types/desktop-sync-ack-detail";
import { NextResponse } from "next/server";
import { isUuid } from "@/lib/is-uuid";
import {
  badRequestResponse,
  errorResponse,
  logRequestBodyOverCap,
  payloadTooLargeResponse,
  readCappedRequestText,
  requestBodyTruncationError,
} from "@/lib/route-utils";

export function requireComputeTargetId(
  request: Request
):
  | { computeTargetId: string; response: null }
  | { computeTargetId: null; response: NextResponse<ApiResult<never>> } {
  const computeTargetId = new URL(request.url).searchParams
    .get("computeTargetId")
    ?.trim();
  if (!computeTargetId) {
    return {
      computeTargetId: null,
      response: badRequestResponse("computeTargetId is required", {
        details: { reason: DESKTOP_SYNC_ACK_REASON_COMPUTE_TARGET_ID_INVALID },
      }),
    };
  }
  if (!isUuid(computeTargetId)) {
    return {
      computeTargetId: null,
      response: badRequestResponse("computeTargetId must be a UUID", {
        details: { reason: DESKTOP_SYNC_ACK_REASON_COMPUTE_TARGET_ID_INVALID },
      }),
    };
  }
  return { computeTargetId, response: null };
}

type BoundedJsonBodyResponseBuilders = {
  invalidJson?: () => NextResponse<ApiResult<never>>;
  payloadTooLarge?: () => NextResponse<ApiResult<never>>;
  readFailure?: (error: unknown) => NextResponse<ApiResult<never>>;
};

export async function readBoundedJsonBody(
  request: Request,
  maxBytes: number,
  responses: BoundedJsonBodyResponseBuilders = {}
): Promise<
  | { rawBody: unknown; response: null }
  | { rawBody: null; response: NextResponse<ApiResult<never>> }
> {
  let bodyText: string;
  try {
    const capped = await readCappedRequestText(request, maxBytes);
    if (!capped.ok) {
      logRequestBodyOverCap(request, maxBytes);
      return {
        rawBody: null,
        response:
          responses.payloadTooLarge?.() ??
          payloadTooLargeResponse("Request body too large"),
      };
    }
    const truncationError = requestBodyTruncationError(
      request,
      capped.bytesRead
    );
    if (truncationError !== null) {
      return {
        rawBody: null,
        response:
          responses.readFailure?.(truncationError) ??
          errorResponse("Failed to read request body", truncationError),
      };
    }
    bodyText = capped.value;
  } catch (error) {
    return {
      rawBody: null,
      response:
        responses.readFailure?.(error) ??
        errorResponse("Failed to read request body", error),
    };
  }

  try {
    return { rawBody: JSON.parse(bodyText) as unknown, response: null };
  } catch {
    return {
      rawBody: null,
      response:
        responses.invalidJson?.() ?? badRequestResponse("Invalid JSON body"),
    };
  }
}

export function rateLimitedResponse(
  code: string,
  retryAfterSeconds?: number
): NextResponse<ApiResult<never>> {
  return NextResponse.json(failure("Rate limited", { code }), {
    status: 429,
    ...(retryAfterSeconds === undefined
      ? {}
      : { headers: { "Retry-After": String(retryAfterSeconds) } }),
  });
}

export async function readBoundedMaybeGzipJsonBody(
  request: Request,
  maxBytes: number
): Promise<
  | { rawBody: unknown; response: null }
  | { rawBody: null; response: NextResponse<ApiResult<never>> }
> {
  const encoding = request.headers
    .get(SYNC_CONTENT_ENCODING_HEADER)
    ?.trim()
    .toLowerCase();
  if (encoding !== SyncPayloadEncoding.Gzip) {
    return readBoundedJsonBody(request, maxBytes);
  }

  let capped: { ok: true; value: Buffer; bytesRead: number } | { ok: false };
  try {
    capped = await readCappedRequestBytes(request, maxBytes);
  } catch (error) {
    return {
      rawBody: null,
      response: errorResponse("Failed to read request body", error),
    };
  }
  if (!capped.ok) {
    logRequestBodyOverCap(request, maxBytes);
    return {
      rawBody: null,
      response: payloadTooLargeResponse("Request body too large"),
    };
  }
  const truncationError = requestBodyTruncationError(request, capped.bytesRead);
  if (truncationError !== null) {
    return {
      rawBody: null,
      response: errorResponse("Failed to read request body", truncationError),
    };
  }

  let jsonText: string;
  try {
    jsonText = gunzipSync(capped.value, {
      maxOutputLength: SYNC_DECOMPRESSED_BYTE_CEILING,
    }).toString("utf8");
  } catch {
    return {
      rawBody: null,
      response: badRequestResponse("Invalid compressed body"),
    };
  }

  try {
    return { rawBody: JSON.parse(jsonText) as unknown, response: null };
  } catch {
    return { rawBody: null, response: badRequestResponse("Invalid JSON body") };
  }
}

export async function readCappedRequestBytes(
  request: Request,
  maxBytes: number
): Promise<{ ok: true; value: Buffer; bytesRead: number } | { ok: false }> {
  const reader = request.body?.getReader();
  if (!reader) {
    return { ok: true, value: Buffer.alloc(0), bytesRead: 0 };
  }

  const chunks: Buffer[] = [];
  let bytesRead = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      return { ok: true, value: Buffer.concat(chunks), bytesRead };
    }
    bytesRead += value.byteLength;
    if (bytesRead > maxBytes) {
      await reader.cancel();
      return { ok: false };
    }
    chunks.push(Buffer.from(value));
  }
}

export const DESKTOP_HANDSHAKE_REQUEST_MAX_BYTES = 65_536;
