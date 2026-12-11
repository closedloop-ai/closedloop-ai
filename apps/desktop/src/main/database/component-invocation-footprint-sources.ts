import {
  AGENT_COMPONENT_FOOTPRINT_SOURCE,
  type AgentComponentFootprint,
  AgentComponentFootprintSource,
  agentComponentFootprintFromTokenCount,
} from "@repo/api/src/types/agent-component-footprint";
import type { AgentComponentInvocationKind } from "@repo/api/src/types/agent-component-invocation";

export function withCandidateFootprint(value: number | null | undefined): {
  footprint?: AgentComponentFootprint;
} {
  const footprint = agentComponentFootprintFromTokenCount(value);
  return footprint ? { footprint } : {};
}

function storedFootprintTokens(
  data: Record<string, unknown> | null
): number | null {
  const value = data?.toolFootprintTokens;
  return typeof value === "number" ? value : null;
}

export function storedResultPayloadFootprint(
  kind: AgentComponentInvocationKind,
  data: Record<string, unknown> | null
): { footprint?: AgentComponentFootprint } {
  return AGENT_COMPONENT_FOOTPRINT_SOURCE[kind] ===
    AgentComponentFootprintSource.ResultPayload
    ? withCandidateFootprint(storedFootprintTokens(data))
    : {};
}
