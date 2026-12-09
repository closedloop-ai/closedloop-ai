import type { AgentComponent } from "@repo/api/src/types/agent-component";

export function resolveComponentAuthors(
  component: Pick<AgentComponent, "owner"> & {
    collaborators?: readonly string[];
  }
): readonly string[] {
  if (component.collaborators && component.collaborators.length > 0) {
    return component.collaborators;
  }
  return component.owner ? [component.owner] : [];
}

export const AGENT_COMPONENT_AUTHORS_LABEL = "Authors" as const;

export const AGENT_COMPONENT_NO_AUTHORS_LABEL = "No authors" as const;
