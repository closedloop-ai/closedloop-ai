import {
  DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_PROTOCOL_VERSION,
  type DesktopClaudeCodeDropCounterInput,
  type DesktopClaudeCodeSessionTelemetryInput,
  type DesktopClaudeCodeTelemetrySyncAck,
  desktopClaudeCodeTelemetrySyncAckSchema,
} from "@repo/api/src/types/desktop-claude-code-telemetry-sync";
import {
  SessionRequestCredentialKind,
  sendSessionClApiRequest,
  unwrapApiEnvelope,
} from "../util/api-response-utils.js";

const TELEMETRY_SYNC_REQUEST_TIMEOUT_MS = 30_000;
const TELEMETRY_SYNC_PATH = "/desktop/claude-code-telemetry/sync";
const PROTOCOL_UNAVAILABLE_STATUSES = new Set([404, 410, 501]);
const ROW_REJECTED_STATUSES = new Set([400]);

export const DesktopClaudeCodeTelemetryClientResultKind = {
  Ack: "ack",
  Rejected: "rejected",
  Unavailable: "unavailable",
  Retry: "retry",
  Deferred: "deferred",
} as const;

export type DesktopClaudeCodeTelemetryClientResult =
  | {
      kind: typeof DesktopClaudeCodeTelemetryClientResultKind.Ack;
      ack: DesktopClaudeCodeTelemetrySyncAck;
    }
  | {
      kind: typeof DesktopClaudeCodeTelemetryClientResultKind.Rejected;
      status: number;
    }
  | {
      kind: typeof DesktopClaudeCodeTelemetryClientResultKind.Unavailable;
      status?: number;
    }
  | {
      kind: typeof DesktopClaudeCodeTelemetryClientResultKind.Retry;
      error: string;
      status?: number;
    }
  | { kind: typeof DesktopClaudeCodeTelemetryClientResultKind.Deferred };

export type DesktopClaudeCodeTelemetryClientOptions = {
  fetch?: typeof fetch;
  getAccessToken: () => Promise<string | null>;
  getApiKey?: () => string | null;
  getApiOrigin: () => string | undefined;
  getComputeTargetId: () => string | null;
  onUnauthorized?: (rejectedToken: string) => void;
};

export type DesktopClaudeCodeTelemetryClient = {
  syncSession(
    input: {
      session?: DesktopClaudeCodeSessionTelemetryInput;
      dropCounters: readonly DesktopClaudeCodeDropCounterInput[];
    },
    canStillSend?: () => boolean
  ): Promise<DesktopClaudeCodeTelemetryClientResult>;
};

export function createDesktopClaudeCodeTelemetryClient(
  options: DesktopClaudeCodeTelemetryClientOptions
): DesktopClaudeCodeTelemetryClient {
  return {
    async syncSession({ session, dropCounters }, canStillSend) {
      if (isSendSuperseded(canStillSend)) {
        return { kind: DesktopClaudeCodeTelemetryClientResultKind.Deferred };
      }
      const request = await resolveRequest(options, canStillSend);
      if (isSendSuperseded(canStillSend)) {
        return { kind: DesktopClaudeCodeTelemetryClientResultKind.Deferred };
      }
      if (!request) {
        return { kind: DesktopClaudeCodeTelemetryClientResultKind.Unavailable };
      }

      try {
        const response = await sendSessionClApiRequest({
          apiOrigin: request.apiOrigin,
          path: TELEMETRY_SYNC_PATH,
          query: { computeTargetId: request.computeTargetId },
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            protocolVersion:
              DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_PROTOCOL_VERSION,
            ...(session ? { session } : {}),
            dropCounters,
          }),
          timeoutMs: TELEMETRY_SYNC_REQUEST_TIMEOUT_MS,
          fetch: options.fetch,
          credential: {
            token: request.token,
            credentialKind: request.credentialKind,
          },
          onUnauthorized: options.onUnauthorized,
        });
        return await classifyTelemetryResponse(response, canStillSend);
      } catch (error) {
        if (isSendSuperseded(canStillSend)) {
          return { kind: DesktopClaudeCodeTelemetryClientResultKind.Deferred };
        }
        return {
          kind: DesktopClaudeCodeTelemetryClientResultKind.Retry,
          error: errorMessage(error),
        };
      }
    },
  };
}

async function resolveRequest(
  options: DesktopClaudeCodeTelemetryClientOptions,
  canStillSend?: () => boolean
): Promise<{
  apiOrigin: string;
  computeTargetId: string;
  token: string;
  credentialKind: SessionRequestCredentialKind;
} | null> {
  const origin = options.getApiOrigin();
  if (!origin) {
    return null;
  }
  const computeTargetId = options.getComputeTargetId();
  if (!computeTargetId) {
    return null;
  }
  const accessToken = await options.getAccessToken();
  if (canStillSend && !canStillSend()) {
    return null;
  }
  if (accessToken) {
    return {
      apiOrigin: origin,
      computeTargetId,
      token: accessToken,
      credentialKind: SessionRequestCredentialKind.AccessToken,
    };
  }
  const apiKey = options.getApiKey?.() ?? null;
  if (!apiKey) {
    return null;
  }
  return {
    apiOrigin: origin,
    computeTargetId,
    token: apiKey,
    credentialKind: SessionRequestCredentialKind.ApiKey,
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isSendSuperseded(canStillSend?: () => boolean): boolean {
  return canStillSend !== undefined && !canStillSend();
}

async function classifyTelemetryResponse(
  response: Response,
  canStillSend?: () => boolean
): Promise<DesktopClaudeCodeTelemetryClientResult> {
  if (isSendSuperseded(canStillSend)) {
    return { kind: DesktopClaudeCodeTelemetryClientResultKind.Deferred };
  }
  if (PROTOCOL_UNAVAILABLE_STATUSES.has(response.status)) {
    return {
      kind: DesktopClaudeCodeTelemetryClientResultKind.Unavailable,
      status: response.status,
    };
  }
  if (ROW_REJECTED_STATUSES.has(response.status)) {
    return {
      kind: DesktopClaudeCodeTelemetryClientResultKind.Rejected,
      status: response.status,
    };
  }
  if (!response.ok) {
    return {
      kind: DesktopClaudeCodeTelemetryClientResultKind.Retry,
      status: response.status,
      error: `claude code telemetry sync returned HTTP ${response.status}`,
    };
  }

  const body = await response.json().catch(() => null);
  if (isSendSuperseded(canStillSend)) {
    return { kind: DesktopClaudeCodeTelemetryClientResultKind.Deferred };
  }
  const parsed = desktopClaudeCodeTelemetrySyncAckSchema.safeParse(
    unwrapApiEnvelope(body)
  );
  if (!parsed.success) {
    return {
      kind: DesktopClaudeCodeTelemetryClientResultKind.Retry,
      error: "claude code telemetry sync returned an invalid ack",
    };
  }
  return {
    kind: DesktopClaudeCodeTelemetryClientResultKind.Ack,
    ack: parsed.data,
  };
}
