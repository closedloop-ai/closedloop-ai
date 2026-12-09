import type { Readable } from "node:stream";
import { SYNC_ACK_DETAIL_MAX_CHARS } from "@repo/api/src/types/agent-session";
import {
  asTranscriptForbiddenCode,
  type TranscriptCompleteRequest,
  type TranscriptCompleteResponse,
  type TranscriptForbiddenCode,
  type TranscriptSkipRequest,
  type TranscriptSkipResponse,
  type TranscriptSyncPlanRequest,
  type TranscriptSyncPlanResponse,
  transcriptCompleteResponseSchema,
  transcriptSkipResponseSchema,
  transcriptSyncPlanResponseSchema,
} from "@repo/api/src/types/desktop-transcripts";
import { sanitizeUntrustedServerText } from "../agent-sync/agent-session-sync-service-helpers.js";
import {
  extractApiFailureEnvelopeCode,
  SessionRequestCredentialKind,
  sendSessionClApiRequest,
  unwrapApiEnvelope,
} from "../util/api-response-utils.js";
import { parseRetryAfterMs } from "./retry-after-header.js";

const CONTROL_REQUEST_TIMEOUT_MS = 30_000;
const UPLOAD_REQUEST_TIMEOUT_MS = 120_000;

const S3_CRC64NVME_HEADER = "x-amz-checksum-crc64nvme";
const TRANSCRIPT_CONTENT_TYPE = "application/x-ndjson";

const S3_ERROR_CODE_PATTERN =
  /<Code>\s{0,16}([A-Za-z0-9._-]{1,128})\s{0,16}<\/Code>/;

const S3_ERROR_ENVELOPE_OPEN = /<Error\s{0,16}>/;
const S3_ERROR_ENVELOPE_CLOSE = /<\/Error\s{0,16}>/;

export class TranscriptSyncClientError extends Error {
  readonly status?: number;
  readonly retryAfterMs?: number;
  readonly forbiddenCode?: TranscriptForbiddenCode;
  readonly s3Upload?: true;
  readonly s3ErrorCode?: string;
  constructor(
    message: string,
    status?: number,
    retryAfterMs?: number,
    forbiddenCode?: TranscriptForbiddenCode,
    s3PutFailure?: { readonly errorCode?: string }
  ) {
    super(message);
    this.name = "TranscriptSyncClientError";
    this.status = status;
    this.retryAfterMs = retryAfterMs;
    this.forbiddenCode = forbiddenCode;
    this.s3Upload = s3PutFailure === undefined ? undefined : true;
    this.s3ErrorCode = s3PutFailure?.errorCode;
  }
}

export type DesktopTranscriptsClientOptions = {
  fetch?: typeof fetch;
  getAccessToken: () => Promise<string | null>;
  getApiOrigin: () => string | undefined;
  onUnauthorized?: (rejectedToken: string) => void;
};

export type DesktopTranscriptsClient = {
  syncPlan(
    request: TranscriptSyncPlanRequest
  ): Promise<TranscriptSyncPlanResponse>;
  uploadPut(
    url: string,
    body: Readable,
    contentLength: number,
    crc64NvmeBase64: string
  ): Promise<void>;
  uploadPart(url: string, body: Readable, contentLength: number): Promise<void>;
  complete(
    request: TranscriptCompleteRequest
  ): Promise<TranscriptCompleteResponse>;
  skip(request: TranscriptSkipRequest): Promise<TranscriptSkipResponse>;
};

export function createDesktopTranscriptsClient(
  options: DesktopTranscriptsClientOptions
): DesktopTranscriptsClient {
  const fetchImpl = options.fetch ?? fetch;

  async function resolveControlRequest(path: string): Promise<{
    apiOrigin: string;
    token: string;
  }> {
    let token: string | null;
    try {
      token = await options.getAccessToken();
    } catch (error) {
      throw new TranscriptSyncClientError(
        `access token unavailable: ${error instanceof Error ? error.message : String(error)}`
      );
    }
    const origin = options.getApiOrigin();
    if (!(token && origin)) {
      throw new TranscriptSyncClientError("not signed in");
    }
    try {
      new URL(path, origin);
    } catch {
      throw new TranscriptSyncClientError(`invalid API origin for ${path}`);
    }
    return { apiOrigin: origin, token };
  }

  async function postControl<T>(
    path: string,
    payload: unknown,
    parse: (value: unknown) => { success: boolean; data?: T }
  ): Promise<T> {
    const { apiOrigin, token } = await resolveControlRequest(path);
    let response: Response;
    try {
      response = await sendSessionClApiRequest({
        apiOrigin,
        path,
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        timeoutMs: CONTROL_REQUEST_TIMEOUT_MS,
        fetch: fetchImpl,
        credential: {
          token,
          credentialKind: SessionRequestCredentialKind.AccessToken,
        },
        onUnauthorized: options.onUnauthorized,
      });
    } catch (error) {
      throw new TranscriptSyncClientError(
        `${path} request failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
    if (!response.ok) {
      const forbidden =
        response.status === 403
          ? await readForbiddenDetail(response)
          : EMPTY_FORBIDDEN_DETAIL;
      throw new TranscriptSyncClientError(
        `${path} returned HTTP ${response.status}${forbidden.detail}`,
        response.status,
        parseRetryAfterMs(response.headers.get("Retry-After"), Date.now()),
        forbidden.forbiddenCode
      );
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new TranscriptSyncClientError(`${path} returned non-JSON`);
    }
    const parsed = parse(unwrapApiEnvelope(body));
    if (!(parsed.success && parsed.data !== undefined)) {
      throw new TranscriptSyncClientError(`${path} response failed validation`);
    }
    return parsed.data;
  }

  async function put(
    url: string,
    body: Readable,
    contentLength: number,
    headers: Record<string, string>,
    label: string
  ): Promise<void> {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: "PUT",
        headers: { ...headers, "Content-Length": String(contentLength) },
        body: body as unknown as RequestInit["body"],
        duplex: "half",
        signal: AbortSignal.timeout(UPLOAD_REQUEST_TIMEOUT_MS),
      } as RequestInit & { duplex: "half" });
    } catch (error) {
      throw new TranscriptSyncClientError(
        `${label} failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
    if (!response.ok) {
      let raw = "";
      try {
        raw = await response.text();
      } catch {}
      const s3ErrorCode = parseS3ErrorCode(raw);
      const detail = raw.replace(/\s+/g, " ").trim().slice(0, 500);
      throw new TranscriptSyncClientError(
        detail
          ? `${label} returned HTTP ${response.status}: ${detail}`
          : `${label} returned HTTP ${response.status}`,
        response.status,
        parseRetryAfterMs(response.headers.get("Retry-After"), Date.now()),
        undefined,
        { errorCode: s3ErrorCode }
      );
    }
  }

  return {
    syncPlan(request) {
      return postControl("/desktop/transcripts/sync-plan", request, (value) =>
        transcriptSyncPlanResponseSchema.safeParse(value)
      );
    },
    uploadPut(url, body, contentLength, crc64NvmeBase64) {
      return put(
        url,
        body,
        contentLength,
        {
          "Content-Type": TRANSCRIPT_CONTENT_TYPE,
          [S3_CRC64NVME_HEADER]: crc64NvmeBase64,
        },
        "transcript fullPut"
      );
    },
    uploadPart(url, body, contentLength) {
      return put(url, body, contentLength, {}, "transcript uploadPart");
    },
    complete(request) {
      return postControl("/desktop/transcripts/complete", request, (value) =>
        transcriptCompleteResponseSchema.safeParse(value)
      );
    },
    skip(request) {
      return postControl("/desktop/transcripts/skip", request, (value) =>
        transcriptSkipResponseSchema.safeParse(value)
      );
    },
  };
}

type ForbiddenDetail = {
  forbiddenCode?: TranscriptForbiddenCode;
  detail: string;
};

const EMPTY_FORBIDDEN_DETAIL: ForbiddenDetail = { detail: "" };

async function readForbiddenDetail(
  response: Response
): Promise<ForbiddenDetail> {
  let raw: string | null = null;
  try {
    raw = extractApiFailureEnvelopeCode(await response.json());
  } catch {}
  if (!raw) {
    return EMPTY_FORBIDDEN_DETAIL;
  }
  const named = sanitizeUntrustedServerText(raw, SYNC_ACK_DETAIL_MAX_CHARS);
  return {
    forbiddenCode: asTranscriptForbiddenCode(raw),
    detail: ` (code: ${named})`,
  };
}

function parseS3ErrorCode(raw: string): string | undefined {
  const open = S3_ERROR_ENVELOPE_OPEN.exec(raw);
  if (open === null) {
    return undefined;
  }
  const contentStart = open.index + open[0].length;
  const content = raw.slice(contentStart);
  const close = S3_ERROR_ENVELOPE_CLOSE.exec(content);
  if (close === null) {
    return undefined;
  }
  return S3_ERROR_CODE_PATTERN.exec(content.slice(0, close.index))?.[1];
}
