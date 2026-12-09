import { computeDefinitionHash } from "./definition-fingerprint";
import { AgentComponentKind } from "./types/agent-component";

export const KNOWN_AGENT_COMPONENT_KINDS: ReadonlySet<string> = new Set(
  Object.values(AgentComponentKind)
);

export function toAgentComponentKind(value: string): AgentComponentKind {
  return (
    KNOWN_AGENT_COMPONENT_KINDS.has(value) ? value : AgentComponentKind.Config
  ) as AgentComponentKind;
}

export function usageScopeHashForContent(
  content: string | null | undefined,
  kind: string
): string | null {
  if (content == null) {
    return null;
  }
  return computeDefinitionHash({
    frontmatter: "",
    body: content,
    kind: toAgentComponentKind(kind),
  }).definitionHash;
}
