"use client";

import type { AgentComponent } from "@repo/api/src/types/agent-component";
import { AgentsListSurfaceV2 } from "@repo/app/agents/components/workspace/agents-list-surface-v2";
import { useOrgSlug } from "@/hooks/use-org-slug";

const WEB_AGENTS_PERSIST_KEY = "agents:web";

export function AgentsListHost() {
  const orgSlug = useOrgSlug();

  const getComponentHref = (item: AgentComponent) =>
    `/${orgSlug}/agents/${encodeURIComponent(item.slug)}`;
  return (
    <AgentsListSurfaceV2
      getComponentHref={getComponentHref}
      persistKey={WEB_AGENTS_PERSIST_KEY}
    />
  );
}
