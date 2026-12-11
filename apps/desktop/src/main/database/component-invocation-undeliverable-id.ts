import { createHash } from "node:crypto";
import type { AgentComponentInvocationSyncItem } from "@repo/api/src/types/agent-component-invocation";
import {
  AgentComponentInvocationSyncPayloadDuplicateIdError,
  AgentComponentInvocationSyncPayloadLimitError,
} from "../agent-sync/agent-component-invocation-sync-payload.js";

const UndeliverableInvocationSetNamespace = {
  Oversized: "oversized-agent-component-invocations:v1",
  Collided: "collided-agent-component-invocations:v1",
} as const;
type UndeliverableInvocationSetNamespace =
  (typeof UndeliverableInvocationSetNamespace)[keyof typeof UndeliverableInvocationSetNamespace];

export function undeliverableInvocationSetId(
  error: unknown,
  sessionId: string,
  items: readonly AgentComponentInvocationSyncItem[]
): string {
  const hash = createHash("sha256");
  hash.update(`${namespaceForUndeliverable(error)}\0`);
  hash.update(sessionId);
  for (const item of items) {
    hash.update("\0");
    hash.update(JSON.stringify(item));
  }
  return hash.digest("hex");
}

function namespaceForUndeliverable(
  error: unknown
): UndeliverableInvocationSetNamespace {
  if (error instanceof AgentComponentInvocationSyncPayloadLimitError) {
    return UndeliverableInvocationSetNamespace.Oversized;
  }
  if (error instanceof AgentComponentInvocationSyncPayloadDuplicateIdError) {
    return UndeliverableInvocationSetNamespace.Collided;
  }
  throw error;
}
