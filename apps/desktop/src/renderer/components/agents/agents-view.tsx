import { AgentsListSurfaceV2 } from "@repo/app/agents/components/workspace/agents-list-surface-v2";
import type { AgentComponentsDataSource } from "@repo/app/agents/data-source/agent-components-data-source";
import { AgentComponentsDataSourceProvider } from "@repo/app/agents/data-source/provider";
import { agentDetailHref } from "../../navigation/route-table";

const DESKTOP_AGENTS_PERSIST_KEY = "agents:desktop";

export function AgentsView({
  dataSource,
}: {
  dataSource?: AgentComponentsDataSource;
} = {}) {
  const body = (
    <AgentsListSurfaceV2
      getComponentHref={(item) => agentDetailHref(item.slug)}
      persistKey={DESKTOP_AGENTS_PERSIST_KEY}
    />
  );

  return dataSource ? (
    <AgentComponentsDataSourceProvider dataSource={dataSource}>
      {body}
    </AgentComponentsDataSourceProvider>
  ) : (
    body
  );
}
