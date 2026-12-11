import {
  DesktopAgentSessionsSyncErrorCode,
  SYNC_ACK_DETAIL_MAX_CHARS,
  SYNC_CONTENT_ENCODING_HEADER,
  SyncPayloadEncoding,
} from "@repo/api/src/types/agent-session";
import { desktopAgentSessionsSyncApiResultValidator } from "@repo/api/src/types/agent-session-sync-api-result";
import {
  chargesItemBudget,
  classifySyncFailure,
  SESSION_METADATA_ROUTE_PROFILE,
} from "../../shared/sync-failure-classification.js";
import type { DesktopAgentSessionsAck } from "../cloud/cloud-protocol.js";
import {
  DesktopAgentSessionsAckReason,
  UNKNOWN_ACK_REASON,
} from "../cloud/cloud-protocol.js";
import { errorMessage } from "../diagnostics/component-sync-diagnostics.js";
import { parseRetryAfterMs } from "../transcript/retry-after-header.js";
import {
  extractApiErrorCode,
  extractApiErrorDetailReason,
  isAbortTimeoutError,
  type SessionFetchOptions,
  SessionRequestCredentialKind,
  sendSessionClApiRequest,
} from "../util/api-response-utils.js";
import { gzipJson } from "./agent-session-sync-compression.js";
import type { AgentSessionSyncTransportPayload } from "./agent-session-sync-contract.js";
import {
  AgentSessionSyncTransportError,
  sanitizeUntrustedServerText,
} from "./agent-session-sync-service-helpers.js";

export const AGENT_SESSIONS_HTTP_REQUEST_TIMEOUT_MS = 30_000;

const SYNC_PATH = "/desktop/agent-sessions/sync";

export type DesktopAgentSessionsClientOptions = SessionFetchOptions & {
  onUnauthorized?: (rejectedToken: string) => void;
};

export type DesktopAgentSessionsSendOptions = {
  compress?: boolean;
};

export type DesktopAgentSessionsClient = {
  sendBatch(
    batch: AgentSessionSyncTransportPayload,
    computeTargetId: string,
    options?: DesktopAgentSessionsSendOptions
  ): Promise<DesktopAgentSessionsAck>;
};

export function createDesktopAgentSessionsClient(
  options: DesktopAgentSessionsClientOptions
): DesktopAgentSessionsClient {
  return {
    async sendBatch(batch, computeTargetId, sendOptions) {
      let token: string | null;
      try {
        token = await options.getAccessToken();
      } catch {
        token = null;
      }
      if (!token) {
        return unauthenticatedAck();
      }

      const origin = options.getApiOrigin();
      if (!origin) {
        throw new AgentSessionSyncTransportError(
          "agent-session sync: API origin unavailable"
        );
      }

      const compress = sendOptions?.compress === true;
      const headers = buildSyncRequestHeaders(compress);
      const body = buildSyncRequestBody(batch, compress);
      let response: Response;
      try {
        response = await sendSessionClApiRequest({
          apiOrigin: origin,
          path: SYNC_PATH,
          method: "POST",
          query: { computeTargetId },
          headers,
          body,
          timeoutMs: AGENT_SESSIONS_HTTP_REQUEST_TIMEOUT_MS,
          fetch: options.fetch,
          credential: {
            token,
            credentialKind: SessionRequestCredentialKind.AccessToken,
          },
          onUnauthorized: options.onUnauthorized,
        });
      } catch (error) {
        if (isAbortTimeoutError(error)) {
          return {
            accepted: false,
            reason: DesktopAgentSessionsAckReason.TransportTimeout,
          };
        }
        throw new AgentSessionSyncTransportError(errorMessage(error), {
          cause: error,
        });
      }

      const responseBody: unknown = await response.json().catch(() => null);
      if (response.ok) {
        return ackFromOkResponse(responseBody);
      }
      return rejectedAck(response.status, responseBody, response.headers);
    },
  };
}

function unauthenticatedAck(): DesktopAgentSessionsAck {
  return {
    accepted: false,
    reason: DesktopAgentSessionsAckReason.Unauthenticated,
  };
}

function ackFromOkResponse(responseBody: unknown): DesktopAgentSessionsAck {
  const parsed =
    desktopAgentSessionsSyncApiResultValidator.safeParse(responseBody);
  if (parsed.success && parsed.data.success === true) {
    const acceptedSessionIds = parsed.data.data.acceptedSessionIds;
    return {
      accepted: true,
      ...(acceptedSessionIds ? { acceptedSessionIds } : {}),
    };
  }
  return {
    accepted: false,
    reason: DesktopAgentSessionsAckReason.IngestionFailed,
  };
}

function rejectedAck(
  status: number,
  responseBody: unknown,
  headers: Headers
): DesktopAgentSessionsAck {
  const detail = extractApiErrorDetailReason(responseBody);
  const code = extractApiErrorCode(responseBody);
  const reason = ackReasonForHttpFailure(status, code);
  const retryAfterMs = parseRetryAfterMs(
    headers.get("Retry-After"),
    Date.now()
  );
  return {
    accepted: false,
    reason,
    ...(detail ? { detail } : {}),
    ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
    ...(reason === UNKNOWN_ACK_REASON && code
      ? {
          unrecognizedReason: sanitizeUntrustedServerText(
            code,
            SYNC_ACK_DETAIL_MAX_CHARS
          ),
        }
      : {}),
  };
}

function buildSyncRequestHeaders(compress: boolean): Record<string, string> {
  return {
    Accept: "application/json",
    "Content-Type": "application/json",
    ...(compress
      ? { [SYNC_CONTENT_ENCODING_HEADER]: SyncPayloadEncoding.Gzip }
      : {}),
  };
}

function buildSyncRequestBody(
  batch: AgentSessionSyncTransportPayload,
  compress: boolean
): string | Uint8Array<ArrayBuffer> {
  return compress ? gzipJson(batch) : JSON.stringify(batch);
}

const KNOWN_REJECTION_CODES: ReadonlySet<string> = new Set<string>([
  ...Object.values(DesktopAgentSessionsAckReason),
  ...Object.values(DesktopAgentSessionsSyncErrorCode),
]);

function isUnrecognizedRejectionCode(code: string | null): boolean {
  return code !== null && code.length > 0 && !KNOWN_REJECTION_CODES.has(code);
}

function ackReasonForHttpFailure(
  status: number,
  code: string | null
): DesktopAgentSessionsAckReason | typeof UNKNOWN_ACK_REASON {
  if (status === 401) {
    return DesktopAgentSessionsAckReason.Unauthenticated;
  }
  if (status === 403) {
    if (code === DesktopAgentSessionsSyncErrorCode.FeatureDisabled) {
      return DesktopAgentSessionsAckReason.FeatureDisabled;
    }
    return DesktopAgentSessionsAckReason.TargetNotOwned;
  }
  if (status === 400 || status === 413) {
    return DesktopAgentSessionsAckReason.ValidationFailed;
  }
  if (status === 408) {
    return DesktopAgentSessionsAckReason.AckTimeout;
  }
  if (status === 429) {
    return DesktopAgentSessionsAckReason.RateLimited;
  }
  if (isUnrecognizedRejectionCode(code)) {
    return UNKNOWN_ACK_REASON;
  }
  if (
    chargesItemBudget(
      classifySyncFailure(SESSION_METADATA_ROUTE_PROFILE, status)
    )
  ) {
    return DesktopAgentSessionsAckReason.ValidationFailed;
  }
  return DesktopAgentSessionsAckReason.IngestionFailed;
}
