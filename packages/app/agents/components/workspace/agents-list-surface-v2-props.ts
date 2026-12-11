import type { AgentComponent } from "@repo/api/src/types/agent-component";

export type AgentsListSurfaceV2Props = {
  getComponentHref: (item: AgentComponent) => string;
  persistKey: string;
};
