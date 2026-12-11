import type { AgentComponentInvocationSyncPart } from "@repo/api/src/types/agent-component-invocation";
import { DesktopAgentComponentInvocationSyncRestErrorCode } from "@repo/api/src/types/desktop-write-lane";
import type {
  AgentComponentInvocationSyncClientResult,
  DesktopAgentComponentInvocationsClient,
} from "../dashboard/desktop-agent-component-invocations-client.js";
import type { ComputeTargetLinkBlockTracker } from "./compute-target-link-block.js";
import {
  invocationPartBatchEvent,
  type SyncLaneBatchEvent,
} from "./sync-lane-cloud-health.js";

export const COMPUTE_TARGET_OWNERSHIP_HEAL_ATTEMPT = 2;

const HEAL_SLOT_CAPACITY = 8;

export const ComputeTargetOwnershipHealOutcome = {
  Healed: "healed",
  RefusedAgain: "refused_again",
  NotReresolved: "not_reresolved",
  Unnameable: "unnameable",
  Inconclusive: "inconclusive",
} as const;
export type ComputeTargetOwnershipHealOutcome =
  (typeof ComputeTargetOwnershipHealOutcome)[keyof typeof ComputeTargetOwnershipHealOutcome];

export type ComputeTargetOwnershipHealer = {
  claimRetryTargetId(refusedComputeTargetId: string): string | null;
  recordOutcome(
    outcome: ComputeTargetOwnershipHealOutcome,
    refusedComputeTargetId: string,
    retriedComputeTargetId: string
  ): void;
};

export type ComputeTargetOwnershipHealerDeps = {
  reresolveComputeTargetId: () => string | null;
  log: (message: string) => void;
};

export function createComputeTargetOwnershipHealer(
  deps: ComputeTargetOwnershipHealerDeps
): ComputeTargetOwnershipHealer {
  const spentComputeTargetIds: string[] = [];
  const log = (
    outcome: ComputeTargetOwnershipHealOutcome,
    computeTargetId: string
  ) => {
    deps.log(
      `compute-target ownership heal ${outcome}: refused target ${computeTargetId}`
    );
  };
  return {
    claimRetryTargetId(refusedComputeTargetId) {
      if (spentComputeTargetIds.includes(refusedComputeTargetId)) {
        return null;
      }
      const reresolved = deps.reresolveComputeTargetId();
      if (reresolved === null) {
        log(
          ComputeTargetOwnershipHealOutcome.Unnameable,
          refusedComputeTargetId
        );
        return null;
      }
      if (reresolved === refusedComputeTargetId) {
        log(
          ComputeTargetOwnershipHealOutcome.NotReresolved,
          refusedComputeTargetId
        );
        return null;
      }
      return reresolved;
    },
    recordOutcome(outcome, refusedComputeTargetId, retriedComputeTargetId) {
      spentComputeTargetIds.push(refusedComputeTargetId);
      if (spentComputeTargetIds.length > HEAL_SLOT_CAPACITY) {
        spentComputeTargetIds.shift();
      }
      deps.log(
        `compute-target ownership heal ${outcome}: refused target ${refusedComputeTargetId}, retried under ${retriedComputeTargetId}`
      );
    },
  };
}

export async function sendInvocationPartWithOwnershipHeal(input: {
  part: AgentComponentInvocationSyncPart;
  computeTargetId: string;
  client: DesktopAgentComponentInvocationsClient;
  computeTargetLinkBlock: ComputeTargetLinkBlockTracker;
  emitSyncBatchEvent: (event: SyncLaneBatchEvent) => void;
  ownershipHealer: ComputeTargetOwnershipHealer;
  recordAccepted: (result: AgentComponentInvocationSyncClientResult) => void;
}): Promise<AgentComponentInvocationSyncClientResult> {
  const first = await sendOneInvocationPart(input, input.computeTargetId);
  if (!isOwnershipRefusal(first)) {
    return first;
  }
  const retryTargetId = input.ownershipHealer.claimRetryTargetId(
    input.computeTargetId
  );
  if (retryTargetId === null) {
    return first;
  }
  const retried = await sendOneInvocationPart(
    input,
    retryTargetId,
    COMPUTE_TARGET_OWNERSHIP_HEAL_ATTEMPT
  );
  const outcome = healOutcome(retried);
  input.ownershipHealer.recordOutcome(
    outcome,
    input.computeTargetId,
    retryTargetId
  );
  return outcome === ComputeTargetOwnershipHealOutcome.Inconclusive
    ? first
    : retried;
}

function healOutcome(
  retried: AgentComponentInvocationSyncClientResult
): ComputeTargetOwnershipHealOutcome {
  if (retried.kind === "ack" && retried.ack.accepted) {
    return ComputeTargetOwnershipHealOutcome.Healed;
  }
  if (isOwnershipRefusal(retried)) {
    return ComputeTargetOwnershipHealOutcome.RefusedAgain;
  }
  return ComputeTargetOwnershipHealOutcome.Inconclusive;
}

async function sendOneInvocationPart(
  input: {
    part: AgentComponentInvocationSyncPart;
    client: DesktopAgentComponentInvocationsClient;
    computeTargetLinkBlock: ComputeTargetLinkBlockTracker;
    emitSyncBatchEvent: (event: SyncLaneBatchEvent) => void;
    recordAccepted: (result: AgentComponentInvocationSyncClientResult) => void;
  },
  computeTargetId: string,
  attempt?: number
): Promise<AgentComponentInvocationSyncClientResult> {
  const result = await input.client.syncPart(input.part, computeTargetId);
  const batchEvent = invocationPartBatchEvent(result);
  input.emitSyncBatchEvent(
    attempt === undefined ? batchEvent : { ...batchEvent, attempt }
  );
  input.computeTargetLinkBlock.observe(batchEvent, computeTargetId);
  input.recordAccepted(result);
  return result;
}

function isOwnershipRefusal(
  result: AgentComponentInvocationSyncClientResult
): boolean {
  return (
    result.kind === "retry" &&
    result.forbiddenCode ===
      DesktopAgentComponentInvocationSyncRestErrorCode.TargetNotOwned
  );
}
