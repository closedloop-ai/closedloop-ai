import {
  type AgentComponentInvocationSyncAckState as AgentComponentInvocationAckState,
  type AgentComponentInvocationSyncAck,
  AgentComponentInvocationSyncAckState,
  type AgentComponentInvocationSyncBatch,
  type AgentComponentInvocationSyncPart,
  type AgentComponentInvocationSyncProtocolVersion,
  AgentComponentInvocationSyncRejectReason,
} from "@repo/api/src/types/agent-component-invocation";
import { DesktopAgentComponentInvocationSyncRestErrorCode } from "@repo/api/src/types/desktop-write-lane";
import {
  classifySyncFailure,
  INVOCATION_PARTS_ROUTE_PROFILE,
  SyncFailureClass,
} from "../../shared/sync-failure-classification.js";
import { parseRetryAfterMs } from "../transcript/retry-after-header.js";
import {
  SessionRequestCredentialKind,
  sendSessionClApiRequest,
  unwrapApiEnvelope,
} from "../util/api-response-utils.js";

const INVOCATION_SYNC_REQUEST_TIMEOUT_MS = 30_000;

const KNOWN_FORBIDDEN_CODES: ReadonlySet<string> = new Set<string>(
  Object.values(DesktopAgentComponentInvocationSyncRestErrorCode)
);

export type DesktopAgentComponentInvocationsClientOptions = {
  fetch?: typeof fetch;
  getAccessToken: () => Promise<string | null>;
  getApiKey?: () => string | null;
  getApiOrigin: () => string | undefined;
  getComputeTargetId: () => string | null;
  onUnauthorized?: (rejectedToken: string) => void;
};

export type AgentComponentInvocationSyncClientResult =
  | { kind: "ack"; ack: AgentComponentInvocationSyncAck }
  | { kind: "unavailable"; retryAfterMs?: number; status?: number }
  | {
      kind: "retry";
      error: string;
      retryAfterMs?: number;
      status?: number;
      forbiddenCode?: DesktopAgentComponentInvocationSyncRestErrorCode;
    };

export type DesktopAgentComponentInvocationsClient = {
  syncPart(
    part: AgentComponentInvocationSyncPart,
    computeTargetId?: string
  ): Promise<AgentComponentInvocationSyncClientResult>;
};

export function createDesktopAgentComponentInvocationsClient(
  options: DesktopAgentComponentInvocationsClientOptions
): DesktopAgentComponentInvocationsClient {
  const fetchImpl = options.fetch ?? fetch;

  return {
    async syncPart(part, computeTargetId) {
      const request = await resolveRequest(options, computeTargetId);
      if (!request) {
        return { kind: "unavailable" };
      }
      const payload: AgentComponentInvocationSyncBatch = {
        protocolVersion: part.protocolVersion,
        parts: [part],
      };

      let response: Response;
      try {
        response = await sendSessionClApiRequest({
          apiOrigin: request.apiOrigin,
          path: "/desktop/agent-sessions/invocations/sync",
          query: { computeTargetId: request.computeTargetId },
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
          timeoutMs: INVOCATION_SYNC_REQUEST_TIMEOUT_MS,
          fetch: fetchImpl,
          credential: {
            token: request.token,
            credentialKind: request.credentialKind,
          },
          onUnauthorized: options.onUnauthorized,
        });
      } catch (error) {
        return { kind: "retry", error: errorMessage(error) };
      }

      const retryAfterMs = parseRetryAfterMs(
        response.headers.get("Retry-After"),
        Date.now()
      );
      if (!response.ok) {
        return invocationFailureResult({
          part,
          status: response.status,
          retryAfterMs,
          forbiddenCode:
            response.status === 403
              ? await readForbiddenCode(response)
              : undefined,
        });
      }

      const body = await response.json().catch(() => null);
      const ack = parseAck(unwrapApiEnvelope(body), part.protocolVersion);
      if (!ack) {
        return {
          kind: "retry",
          error: "invocation sync returned an invalid ack",
        };
      }
      if (
        !ack.accepted &&
        ack.reason ===
          AgentComponentInvocationSyncRejectReason.ProtocolUnsupported
      ) {
        return { kind: "unavailable" };
      }
      return { kind: "ack", ack };
    },
  };
}

async function resolveRequest(
  options: DesktopAgentComponentInvocationsClientOptions,
  computeTargetIdOverride?: string
): Promise<{
  apiOrigin: string;
  computeTargetId: string;
  token: string;
  credentialKind: SessionRequestCredentialKind;
} | null> {
  const computeTargetId =
    computeTargetIdOverride ?? options.getComputeTargetId();
  const origin = options.getApiOrigin();
  if (!(computeTargetId && origin)) {
    return null;
  }
  let credential: {
    token: string;
    credentialKind: SessionRequestCredentialKind;
  } | null = null;
  try {
    const token = await options.getAccessToken();
    if (token) {
      credential = {
        token,
        credentialKind: SessionRequestCredentialKind.AccessToken,
      };
    }
  } catch {}
  const apiKey = credential ? null : (options.getApiKey?.() ?? null);
  if (apiKey) {
    credential = {
      token: apiKey,
      credentialKind: SessionRequestCredentialKind.ApiKey,
    };
  }
  if (!credential) {
    return null;
  }
  try {
    new URL("/desktop/agent-sessions/invocations/sync", origin);
    return { apiOrigin: origin, computeTargetId, ...credential };
  } catch {
    return null;
  }
}

function parseAck(
  value: unknown,
  expectedProtocolVersion: AgentComponentInvocationSyncProtocolVersion
): AgentComponentInvocationSyncAck | null {
  if (!(value && typeof value === "object")) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.accepted !== "boolean" ||
    record.protocolVersion !== expectedProtocolVersion ||
    typeof record.externalGenerationId !== "string" ||
    typeof record.partIndex !== "number" ||
    !Number.isInteger(record.partIndex) ||
    typeof record.partHash !== "string"
  ) {
    return null;
  }
  if (record.accepted) {
    if (!isAckState(record.state)) {
      return null;
    }
    return {
      accepted: true,
      protocolVersion: expectedProtocolVersion,
      externalGenerationId: record.externalGenerationId,
      partIndex: record.partIndex,
      partHash: record.partHash,
      state: record.state,
    };
  }
  if (!isRejectReason(record.reason)) {
    return null;
  }
  return {
    accepted: false,
    protocolVersion: expectedProtocolVersion,
    externalGenerationId: record.externalGenerationId,
    partIndex: record.partIndex,
    partHash: record.partHash,
    reason: record.reason,
  };
}

function isAckState(value: unknown): value is AgentComponentInvocationAckState {
  return Object.values(AgentComponentInvocationSyncAckState).includes(
    value as AgentComponentInvocationAckState
  );
}

function isRejectReason(
  value: unknown
): value is AgentComponentInvocationSyncRejectReason {
  return Object.values(AgentComponentInvocationSyncRejectReason).includes(
    value as AgentComponentInvocationSyncRejectReason
  );
}

function retryResult(
  error: string,
  status: number | undefined,
  retryAfterMs: number | undefined,
  forbiddenCode?: DesktopAgentComponentInvocationSyncRestErrorCode
): AgentComponentInvocationSyncClientResult {
  return {
    kind: "retry",
    ...(status === undefined ? {} : { status }),
    error,
    ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
    ...(forbiddenCode === undefined ? {} : { forbiddenCode }),
  };
}

function unavailableResult(
  status: number,
  retryAfterMs: number | undefined
): AgentComponentInvocationSyncClientResult {
  return {
    kind: "unavailable",
    status,
    ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type InvocationFailureContext = {
  readonly part: AgentComponentInvocationSyncPart;
  readonly status: number;
  readonly retryAfterMs: number | undefined;
  readonly forbiddenCode:
    | DesktopAgentComponentInvocationSyncRestErrorCode
    | undefined;
};

const FAILURE_RESULT_BY_CLASS: Record<
  SyncFailureClass,
  (
    context: InvocationFailureContext
  ) => AgentComponentInvocationSyncClientResult
> = {
  [SyncFailureClass.ProtocolAbsent]: (context) =>
    unavailableResult(context.status, context.retryAfterMs),
  [SyncFailureClass.Item]: (context) => ({
    kind: "ack",
    ack: {
      accepted: false,
      protocolVersion: context.part.protocolVersion,
      externalGenerationId: context.part.externalGenerationId,
      partIndex: context.part.partIndex,
      partHash: context.part.partHash,
      reason: AgentComponentInvocationSyncRejectReason.ValidationFailed,
    },
  }),
  [SyncFailureClass.Environmental]: (context) =>
    retryResult(
      `invocation sync returned HTTP ${context.status}`,
      context.status,
      context.retryAfterMs,
      context.forbiddenCode
    ),
};

function invocationFailureResult(
  context: InvocationFailureContext
): AgentComponentInvocationSyncClientResult {
  return FAILURE_RESULT_BY_CLASS[
    classifySyncFailure(INVOCATION_PARTS_ROUTE_PROFILE, context.status)
  ](context);
}

async function readForbiddenCode(
  response: Response
): Promise<DesktopAgentComponentInvocationSyncRestErrorCode | undefined> {
  const body: unknown = await response.json().catch(() => null);
  if (!(body && typeof body === "object")) {
    return undefined;
  }
  const code = Reflect.get(body, "code");
  return KNOWN_FORBIDDEN_CODES.has(code as string)
    ? (code as DesktopAgentComponentInvocationSyncRestErrorCode)
    : undefined;
}
