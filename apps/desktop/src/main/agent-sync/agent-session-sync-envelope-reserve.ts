import { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";
import { DATA_SYNC_LEVELS } from "@repo/api/src/types/data-sync-level";
import {
  type AgentSessionSyncBatchInput,
  buildAgentSessionSyncBatch,
} from "./agent-session-sync-contract.js";
import { estimateAgentSessionSyncBatchBytes } from "./agent-session-sync-payload.js";

const RESERVE_BATCH_ID = "00000000-0000-4000-8000-000000000000";

type EnvelopeReserveInput = {
  [K in keyof AgentSessionSyncBatchInput]-?: AgentSessionSyncBatchInput[K];
};

const ENVELOPE_RESERVE_AXES = {
  batchId: [RESERVE_BATCH_ID],
  syncMode: Object.values(AgentSessionSyncMode),
  sessions: [[]],
  compress: [false, true],
  dataSyncLevel: [undefined, ...DATA_SYNC_LEVELS],
} satisfies {
  readonly [K in keyof EnvelopeReserveInput]: readonly EnvelopeReserveInput[K][];
};

export const AGENT_SESSION_SYNC_BATCH_ENVELOPE_BYTES = Math.max(
  ...agentSessionSyncBatchEnvelopeInputs().map((input) =>
    estimateAgentSessionSyncBatchBytes(buildAgentSessionSyncBatch(input))
  )
);

export function maxSessionPayloadBytesForBatch(maxBatchBytes: number): number {
  return Math.max(0, maxBatchBytes - AGENT_SESSION_SYNC_BATCH_ENVELOPE_BYTES);
}

function agentSessionSyncBatchEnvelopeInputs(): EnvelopeReserveInput[] {
  const inputs: EnvelopeReserveInput[] = [];
  for (const batchId of ENVELOPE_RESERVE_AXES.batchId) {
    for (const syncMode of ENVELOPE_RESERVE_AXES.syncMode) {
      for (const sessions of ENVELOPE_RESERVE_AXES.sessions) {
        for (const compress of ENVELOPE_RESERVE_AXES.compress) {
          for (const dataSyncLevel of ENVELOPE_RESERVE_AXES.dataSyncLevel) {
            const input: EnvelopeReserveInput = {
              batchId,
              syncMode,
              sessions,
              compress,
              dataSyncLevel,
            };
            inputs.push(input);
          }
        }
      }
    }
  }
  return inputs;
}
