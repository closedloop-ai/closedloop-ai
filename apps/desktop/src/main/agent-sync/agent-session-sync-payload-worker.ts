import { parentPort } from "node:worker_threads";
import type { MetadataContentPolicy } from "@repo/lib/agent-sessions/metadata-preview";
import { syncPayloadSizerFor } from "./agent-session-sync-compression.js";
import type { SyncedAgentSession } from "./agent-session-sync-contract.js";
import {
  type PreparedAgentSessionPayload,
  prepareAgentSessionPayload,
} from "./agent-session-sync-payload.js";

export type PayloadWorkerRequest = {
  requestId: string;
  sessions: SyncedAgentSession[];
  maxBytes: number;
  compress?: boolean;
  activityChunkingSupported?: boolean;
  prRefChunkingSupported?: boolean;
  operationEvidenceUnboundedPaging?: boolean;
  contentPolicy?: MetadataContentPolicy;
};

type PayloadWorkerResponse =
  | {
      requestId: string;
      ok: true;
      payloads: PreparedAgentSessionPayload[];
    }
  | {
      requestId: string;
      ok: false;
      error: string;
      errorName?: string;
    };

parentPort?.on("message", (message: PayloadWorkerRequest) => {
  const response = preparePayloadWorkerResponse(message);
  parentPort?.postMessage(response);
});

export function preparePayloadWorkerResponse(
  message: PayloadWorkerRequest
): PayloadWorkerResponse {
  try {
    const sizer = syncPayloadSizerFor(message.compress === true);
    return {
      requestId: message.requestId,
      ok: true,
      payloads: message.sessions.map((session) =>
        prepareAgentSessionPayload(
          session,
          message.maxBytes,
          sizer,
          undefined,
          message.activityChunkingSupported === true,
          message.contentPolicy,
          message.prRefChunkingSupported === true,
          message.operationEvidenceUnboundedPaging === true
        )
      ),
    };
  } catch (error) {
    return {
      requestId: message.requestId,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      errorName: error instanceof Error ? error.name : undefined,
    };
  }
}
