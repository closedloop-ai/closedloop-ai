import {
  AGENT_COMPONENT_INVOCATION_SYNC_MAX_GENERATION_ITEMS,
  type AgentComponentInvocationCompleteGeneration,
  type AgentComponentInvocationSyncPart,
} from "@repo/api/src/types/agent-component-invocation";
import { AgentComponentInvocationSyncLocalError } from "../agent-sync/agent-component-invocation-sync-constants.js";
import {
  AgentComponentInvocationSyncPayloadContractError,
  AgentComponentInvocationSyncPayloadDuplicateIdError,
  AgentComponentInvocationSyncPayloadLimitError,
  prepareAgentComponentInvocationSyncParts,
} from "../agent-sync/agent-component-invocation-sync-payload.js";

export type InvocationSyncPartsBuild = {
  parts: AgentComponentInvocationSyncPart[];
  localError: AgentComponentInvocationSyncLocalError | null;
  localErrorDetail: string | null;
};

export function buildInvocationSyncParts(
  generation: AgentComponentInvocationCompleteGeneration
): InvocationSyncPartsBuild {
  if (
    generation.items.length >
    AGENT_COMPONENT_INVOCATION_SYNC_MAX_GENERATION_ITEMS
  ) {
    return {
      parts: [],
      localError:
        AgentComponentInvocationSyncLocalError.GenerationItemLimitExceeded,
      localErrorDetail: null,
    };
  }
  try {
    return {
      parts: prepareAgentComponentInvocationSyncParts(generation),
      localError: null,
      localErrorDetail: null,
    };
  } catch (error) {
    const localError = localInvocationSyncError(error);
    if (!localError) {
      throw error;
    }
    return {
      parts: [],
      localError,
      localErrorDetail: error instanceof Error ? error.message : String(error),
    };
  }
}

function localInvocationSyncError(
  error: unknown
): AgentComponentInvocationSyncLocalError | null {
  if (error instanceof AgentComponentInvocationSyncPayloadContractError) {
    return AgentComponentInvocationSyncLocalError.WirePayloadContractViolation;
  }
  if (error instanceof AgentComponentInvocationSyncPayloadLimitError) {
    return AgentComponentInvocationSyncLocalError.GenerationWireLimitExceeded;
  }
  if (error instanceof AgentComponentInvocationSyncPayloadDuplicateIdError) {
    return AgentComponentInvocationSyncLocalError.DuplicateInvocationId;
  }
  return null;
}
