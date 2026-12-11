import type { ApiAdapter } from "@repo/app/shared/api/api-adapter";
import { ApiAdapterProvider } from "@repo/app/shared/api/provider";
import type { RememberedOptionsMenuProbe } from "@repo/app/shared/remembered-view/testing/options-menu-probe";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { AgentsListSurfaceV2 } from "../components/workspace/agents-list-surface-v2";
import type { AgentComponentsDataSource } from "../data-source/agent-components-data-source";
import { AgentComponentsDataSourceProvider } from "../data-source/provider";

export function agentsViewMenuProbe(
  persistKey: string
): RememberedOptionsMenuProbe {
  function AgentsPage() {
    const [queryClient] = useState(
      () => new QueryClient({ defaultOptions: { queries: { retry: false } } })
    );
    return (
      <QueryClientProvider client={queryClient}>
        <ApiAdapterProvider adapter={UNUSED_API}>
          <AgentComponentsDataSourceProvider dataSource={EMPTY_INVENTORY}>
            <AgentsListSurfaceV2
              getComponentHref={hrefOf}
              persistKey={persistKey}
            />
          </AgentComponentsDataSourceProvider>
        </ApiAdapterProvider>
      </QueryClientProvider>
    );
  }
  return {
    narrowTriggers: ["View"],
    Page: AgentsPage,
    triggers: ["Options", "View"],
  };
}

const UNUSED_API: ApiAdapter = {
  resolveApiOrigin: () => "http://contract.invalid",
};

const EMPTY_INVENTORY: AgentComponentsDataSource = {
  detail: () => Promise.reject(new Error("detail unused by the View menu")),
  honorsDateWindow: false,
  list: () => Promise.resolve({ items: [], total: 0 }),
  scope: "agents:contract",
};

function hrefOf(item: { readonly id: string }): string {
  return `/agents/${item.id}`;
}
