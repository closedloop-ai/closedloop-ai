import { SyncReason } from "@closedloop-ai/telemetry-contract/sync";
import {
  classifyComponentSyncHttpStatus,
  componentSyncReasonFor,
} from "../agent-sync/agent-component-sync-classification.js";
import {
  ComponentSyncSendOutcome,
  type ComponentSyncSendResult,
} from "../agent-sync/agent-component-sync-dead-letter.js";
import type { DesktopAgentComponentsPayload } from "../agent-sync/agent-session-sync-source.js";
import { resolveDesktopCloudCredential } from "../auth/desktop-cloud-credential.js";
import {
  createTransitionLogger,
  errorMessage,
} from "../diagnostics/component-sync-diagnostics.js";
import { parseRetryAfterMs } from "../transcript/retry-after-header.js";
import {
  type BoundedResponseText,
  extractApiFailureEnvelopeCode,
  readBoundedResponseText,
  SessionRequestCredentialKind,
  sendSessionClApiRequest,
} from "../util/api-response-utils.js";

const COMPONENTS_SYNC_REQUEST_TIMEOUT_MS = 30_000;

export const COMPONENTS_SYNC_REQUEST_MAX_BYTES = 262_144;

const COMPONENTS_CHUNK_ENVELOPE_HEADROOM_BYTES = 8192;

export const COMPONENTS_CHUNK_BYTE_BUDGET =
  COMPONENTS_SYNC_REQUEST_MAX_BYTES - COMPONENTS_CHUNK_ENVELOPE_HEADROOM_BYTES;

const TAG = "components-sync-client";

const MAX_CODED_FAILURE_BODY_BYTES = 8192;

const UNREAD_FAILURE_BODY: BoundedResponseText = { text: "", truncated: false };

const textEncoder = new TextEncoder();

type SyncedComponent = DesktopAgentComponentsPayload["components"][number];

function byteLength(value: string): number {
  return textEncoder.encode(value).byteLength;
}

export function chunkComponentsByByteSize(
  components: SyncedComponent[],
  byteBudget: number = COMPONENTS_CHUNK_BYTE_BUDGET
): { chunks: SyncedComponent[][]; oversized: SyncedComponent[] } {
  const chunks: SyncedComponent[][] = [];
  const oversized: SyncedComponent[] = [];
  let current: SyncedComponent[] = [];
  let currentBytes = 0;

  for (const component of components) {
    const componentBytes = byteLength(JSON.stringify(component));

    if (componentBytes > byteBudget) {
      if (current.length > 0) {
        chunks.push(current);
        current = [];
        currentBytes = 0;
      }
      oversized.push(component);
      continue;
    }

    const separatorBytes = current.length > 0 ? 1 : 0;
    if (
      current.length > 0 &&
      currentBytes + separatorBytes + componentBytes > byteBudget
    ) {
      chunks.push(current);
      current = [];
      currentBytes = 0;
    }
    current.push(component);
    currentBytes += (current.length > 1 ? 1 : 0) + componentBytes;
  }

  if (current.length > 0) {
    chunks.push(current);
  }

  return { chunks, oversized };
}

export type DesktopComponentsClientOptions = {
  fetch?: typeof fetch;
  getAccessToken: () => Promise<string | null>;
  getApiOrigin: () => string | undefined;
  getComputeTargetId: () => string | null;
  onUnauthorized?: (rejectedToken: string) => void;
};

type ResolvedRequest = {
  apiOrigin: string;
  computeTargetId: string;
  token: string;
};

type ChunkSendOutcome = {
  outcome: ComponentSyncSendOutcome;
  reason?: SyncReason;
  retryAfterMs?: number;
};

export type DesktopComponentsClient = {
  sync(
    payload: DesktopAgentComponentsPayload
  ): Promise<ComponentSyncSendResult>;
};

export function createDesktopComponentsClient(
  options: DesktopComponentsClientOptions
): DesktopComponentsClient {
  const { note } = createTransitionLogger(TAG);

  const resolveCredential = async (): Promise<string | null> => {
    const credential = await resolveDesktopCloudCredential(options, (error) =>
      note(
        "warn",
        "access-token-error",
        `component sync: access token fetch threw: ${errorMessage(error)}`
      )
    );
    if (!credential) {
      note(
        "warn",
        "no-credential",
        "component sync skipped: no first-party session token available (sign in to sync components)"
      );
      return null;
    }
    return credential.token;
  };

  const buildRequest = async (): Promise<ResolvedRequest | null> => {
    const computeTargetId = options.getComputeTargetId();
    if (!computeTargetId) {
      note(
        "warn",
        "no-compute-target",
        "component sync skipped: no compute target yet (offline / pre-auth)"
      );
      return null;
    }

    const token = await resolveCredential();
    if (!token) {
      return null;
    }

    const origin = options.getApiOrigin();
    if (!origin) {
      note(
        "warn",
        "no-api-origin",
        "component sync skipped: no API origin configured"
      );
      return null;
    }

    try {
      new URL("/desktop/components/sync", origin);
    } catch {
      note(
        "warn",
        "invalid-origin",
        `component sync skipped: invalid API origin: ${origin}`
      );
      return null;
    }
    return { apiOrigin: origin, computeTargetId, token };
  };

  const postChunk = async (
    request: ResolvedRequest,
    chunkPayload: DesktopAgentComponentsPayload
  ): Promise<ChunkSendOutcome> => {
    let response: Response;
    try {
      response = await sendSessionClApiRequest({
        apiOrigin: request.apiOrigin,
        path: "/desktop/components/sync",
        query: { computeTargetId: request.computeTargetId },
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(chunkPayload),
        timeoutMs: COMPONENTS_SYNC_REQUEST_TIMEOUT_MS,
        fetch: options.fetch,
        credential: {
          token: request.token,
          credentialKind: SessionRequestCredentialKind.AccessToken,
        },
        onUnauthorized: options.onUnauthorized,
      });
    } catch (error) {
      note(
        "warn",
        "request-failed",
        `component sync request failed: ${errorMessage(error)}`
      );
      return {
        outcome: ComponentSyncSendOutcome.LaneFailure,
        reason: SyncReason.TransportError,
      };
    }

    if (!response.ok) {
      const { text: body, truncated } = await readBoundedResponseText(
        response,
        MAX_CODED_FAILURE_BODY_BYTES
      ).catch(() => UNREAD_FAILURE_BODY);
      const code = truncated ? undefined : failureEnvelopeCode(body);
      const outcome = classifyComponentSyncHttpStatus(response.status, code);
      note(
        "warn",
        `http-${response.status}`,
        `component sync returned HTTP ${response.status} (${outcome}, code=${
          code ?? "none"
        })${body ? `: ${body.slice(0, 200)}` : ""}`
      );
      const retryAfterMs =
        outcome === ComponentSyncSendOutcome.LaneFailure
          ? parseRetryAfterMs(response.headers.get("Retry-After"), Date.now())
          : undefined;
      return {
        outcome,
        reason: componentSyncReasonFor(response.status, code),
        ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
      };
    }
    return { outcome: ComponentSyncSendOutcome.Accepted };
  };

  return {
    async sync(
      payload: DesktopAgentComponentsPayload
    ): Promise<ComponentSyncSendResult> {
      const request = await buildRequest();
      if (!request) {
        return {
          outcome: ComponentSyncSendOutcome.LaneFailure,
          firstUnsentChunkIndex: null,
          chunkCount: 0,
          reason: SyncReason.TransportUnavailable,
        };
      }

      const { chunks, oversized } = chunkComponentsByByteSize(
        payload.components
      );

      for (let index = 0; index < chunks.length; index++) {
        const chunk = chunks[index];
        const chunkPayload: DesktopAgentComponentsPayload = {
          ...payload,
          componentCount: chunk.length,
          components: chunk,
        };
        const chunkResult = await postChunk(request, chunkPayload);
        const chunkOutcome = chunkResult.outcome;
        if (chunkOutcome !== ComponentSyncSendOutcome.Accepted) {
          note(
            "warn",
            "chunk-failed",
            `component sync ${chunkOutcome} on chunk ${index + 1}/${chunks.length} (${chunk.length} component(s)); ${
              chunkOutcome === ComponentSyncSendOutcome.LaneFailure
                ? "lane-wide — pausing without advancing"
                : "permanent per-batch rejection — charging the dead-letter budget"
            }`
          );
          return failedChunkResult(chunkResult, index, chunks.length);
        }
      }

      if (oversized.length > 0) {
        note(
          "warn",
          "oversized-component-retained",
          `component sync found ${oversized.length} oversized component(s) exceeding the ${COMPONENTS_CHUNK_BYTE_BUDGET}-byte per-request budget on their own; treating as a permanent per-batch rejection so the dead-letter budget advances past them — this should not happen now that content is clamped by serialized byte size`
        );
        return {
          outcome: ComponentSyncSendOutcome.BatchRejected,
          firstUnsentChunkIndex: chunks.length,
          chunkCount: chunks.length,
          reason: SyncReason.LocallyOversized,
        };
      }

      if (chunks.length === 0) {
        note("info", "ok", "component sync had no components to send");
        return {
          outcome: ComponentSyncSendOutcome.Accepted,
          firstUnsentChunkIndex: null,
          chunkCount: 0,
        };
      }

      note(
        "info",
        "ok",
        `component sync accepted ${payload.componentCount} component(s) via session auth in ${chunks.length} chunk(s)`
      );
      return {
        outcome: ComponentSyncSendOutcome.Accepted,
        firstUnsentChunkIndex: null,
        chunkCount: chunks.length,
      };
    },
  };
}

function failedChunkResult(
  chunk: ChunkSendOutcome,
  index: number,
  chunkCount: number
): ComponentSyncSendResult {
  return {
    outcome: chunk.outcome,
    firstUnsentChunkIndex: index,
    chunkCount,
    ...(chunk.reason ? { reason: chunk.reason } : {}),
    ...(chunk.retryAfterMs === undefined
      ? {}
      : { retryAfterMs: chunk.retryAfterMs }),
  };
}

function failureEnvelopeCode(body: string): string | undefined {
  if (!body) {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return undefined;
  }
  return extractApiFailureEnvelopeCode(parsed) ?? undefined;
}
