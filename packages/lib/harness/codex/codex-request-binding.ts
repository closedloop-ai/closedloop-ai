import { MAX_CANDIDATE_REQUEST_KEYS } from "@repo/api/src/types/operation-claims";
import {
  TOKEN_SOURCE_IDENTITY_MAX_IDENTIFIERS,
  type TokenSourceIdentity,
  TokenSourceIdentityAvailability,
} from "@repo/api/src/types/token-cost-provenance";
import { requestKeyFor } from "../request-key";
import type { NormalizedToolUse } from "../types";
import { asStr, type Rec, type RolloutAccumulator } from "./codex-accumulator";

export const codexResponseIdScheme = "codex.response.id" as const;

export function awaitRequest(
  acc: RolloutAccumulator,
  toolUse: NormalizedToolUse
): void {
  acc.callsAwaitingRequest.push(toolUse);
}

export function recordTokenUsageRecord(acc: RolloutAccumulator, p: Rec): void {
  const payload = (p.payload ?? p) as Rec;
  const responseId = asStr(payload.response_id);
  if (!responseId) {
    for (const toolUse of acc.callsAwaitingRequest) {
      markUnresolved(toolUse);
    }
    acc.candidatesAwaitingRequest = acc.candidatesAwaitingRequest.filter(
      ({ outer, nested }) => {
        if (!acc.callsAwaitingRequest.includes(outer)) {
          return true;
        }
        markUnresolved(nested);
        return false;
      }
    );
    acc.callsAwaitingRequest = [];
    return;
  }
  const requestKey = requestKeyFor(codexResponseIdScheme, responseId);
  for (const toolUse of acc.callsAwaitingRequest) {
    toolUse.requestKey ??= requestKey;
  }
  acc.candidatesAwaitingRequest = acc.candidatesAwaitingRequest.filter(
    ({ outer, nested }) => {
      if (!acc.callsAwaitingRequest.includes(outer)) {
        return true;
      }
      addCandidate(nested, requestKey);
      return false;
    }
  );
  acc.callsAwaitingRequest = [];
  acc.responsesSinceUsage.push(responseId);
}

export function bindNestedCall(
  acc: RolloutAccumulator,
  nested: NormalizedToolUse
): void {
  const open = [...acc.toolCallIndex].filter(
    ([callId]) => !acc.completedCallIds.has(callId)
  );
  if (open.length > 1) {
    bindCandidates(acc, nested, open);
    return;
  }
  const [only] = open;
  if (only === undefined) {
    return;
  }
  const outer = acc.toolUses[only[1]];
  if (outer?.requestKey) {
    nested.requestKey = outer.requestKey;
  } else if (outer && acc.callsAwaitingRequest.includes(outer)) {
    acc.callsAwaitingRequest.push(nested);
  }
}

function bindCandidates(
  acc: RolloutAccumulator,
  nested: NormalizedToolUse,
  open: readonly [string, number][]
): void {
  for (const [, index] of open) {
    const outer = acc.toolUses[index];
    if (outer?.requestKey) {
      addCandidate(nested, outer.requestKey);
    } else if (outer && acc.callsAwaitingRequest.includes(outer)) {
      acc.candidatesAwaitingRequest.push({ outer, nested });
    }
  }
}

function addCandidate(nested: NormalizedToolUse, requestKey: string): void {
  const candidates = nested.candidateRequestKeys ?? [];
  if (nested.requestUnresolved || candidates.includes(requestKey)) {
    return;
  }
  if (candidates.length >= MAX_CANDIDATE_REQUEST_KEYS) {
    markUnresolved(nested);
    return;
  }
  nested.candidateRequestKeys = [...candidates, requestKey].sort();
}

function markUnresolved(toolUse: NormalizedToolUse): void {
  if (toolUse.requestKey) {
    return;
  }
  toolUse.requestUnresolved = true;
  toolUse.candidateRequestKeys = undefined;
}

export function takeUsageIdentity(
  acc: RolloutAccumulator
): TokenSourceIdentity | undefined {
  const ids = [...new Set(acc.responsesSinceUsage)];
  acc.responsesSinceUsage = [];
  if (ids.length === 0 || ids.length > TOKEN_SOURCE_IDENTITY_MAX_IDENTIFIERS) {
    return;
  }
  return {
    availability: TokenSourceIdentityAvailability.Available,
    scheme: codexResponseIdScheme,
    sourceRecordIds: ids,
  };
}

export function dropPendingUsage(acc: RolloutAccumulator): void {
  acc.responsesSinceUsage = [];
}
