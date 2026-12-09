import type { AgentComponentListResponse } from "@repo/api/src/types/agent-component";
import type { AgentComponentPageDataResult } from "@repo/api/src/utils/agent-component-page-data";

export const SHARED_AGENT_COMPONENTS_IPC_CHANNELS = {
  list: "desktop:db:list-agent-components",
  detail: "desktop:db:get-agent-component-detail",
  frequency: "desktop:db:get-agent-component-frequency",
  pageData: "desktop:db:get-agent-components-page-data",
  versionUsage: "desktop:db:get-agent-component-version-usage",
} as const;

export const SHARED_AGENT_COMPONENTS_IPC_CHANNEL_LIST = [
  SHARED_AGENT_COMPONENTS_IPC_CHANNELS.list,
  SHARED_AGENT_COMPONENTS_IPC_CHANNELS.detail,
  SHARED_AGENT_COMPONENTS_IPC_CHANNELS.frequency,
  SHARED_AGENT_COMPONENTS_IPC_CHANNELS.pageData,
  SHARED_AGENT_COMPONENTS_IPC_CHANNELS.versionUsage,
] as const;

export type SharedAgentComponentsIpcChannel =
  (typeof SHARED_AGENT_COMPONENTS_IPC_CHANNEL_LIST)[number];

export function emptyAgentComponentsListResponse(): AgentComponentListResponse {
  return {
    items: [],
    total: 0,
    hasMore: false,
  };
}

export function emptyAgentComponentsPageDataResponse(): AgentComponentPageDataResult {
  return {
    items: [],
    filteredTotal: 0,
    totalPages: 1,
    page: 0,
    facets: { collaborators: [], sources: [], harnesses: [] },
    current: {
      components: 0,
      invocations: 0,
      locPerDollar: null,
      locPerDollarSampleSize: 0,
      collaborators: 0,
      hasVerifiableLocPerDollar: false,
      invocationsExact: true,
      invocationsPluginCoverage: [],
    },
  };
}

export const SHARED_AGENT_COMPONENTS_TRANSIENT_ERROR_CODE =
  "LOCAL_AGENT_COMPONENTS_SOURCE_TRANSIENT" as const;
