"use client";

import { createContext, type ReactNode, useContext, useMemo } from "react";
import { useApiClient } from "../../shared/api/use-api-client";
import { useApiClientOptional } from "../../shared/api/use-api-client-optional";
import {
  type AgentComponentsDataSource,
  createHttpAgentComponentsDataSource,
} from "./agent-components-data-source";
import {
  type AgentSessionsDataSource,
  createHttpAgentSessionsDataSource,
  HTTP_DATA_SOURCE_SCOPE,
} from "./agent-sessions-data-source";

const AgentComponentsDataSourceContext =
  createContext<AgentComponentsDataSource | null>(null);

export function AgentComponentsDataSourceProvider({
  dataSource,
  children,
}: {
  dataSource: AgentComponentsDataSource;
  children: ReactNode;
}) {
  return (
    <AgentComponentsDataSourceContext.Provider value={dataSource}>
      {children}
    </AgentComponentsDataSourceContext.Provider>
  );
}

export function useAgentComponentsDataSource(): AgentComponentsDataSource {
  const injected = useContext(AgentComponentsDataSourceContext);
  const apiClient = useApiClient();
  return useMemo(
    () => injected ?? createHttpAgentComponentsDataSource(apiClient),
    [injected, apiClient]
  );
}

const AgentSessionsDataSourceContext =
  createContext<AgentSessionsDataSource | null>(null);

export function AgentSessionsDataSourceProvider({
  dataSource,
  children,
}: {
  dataSource: AgentSessionsDataSource;
  children: ReactNode;
}) {
  return (
    <AgentSessionsDataSourceContext.Provider value={dataSource}>
      {children}
    </AgentSessionsDataSourceContext.Provider>
  );
}

export function useAgentSessionsDataSource(): AgentSessionsDataSource {
  const injected = useContext(AgentSessionsDataSourceContext);
  const apiClient = useApiClient();
  return useMemo(
    () => injected ?? createHttpAgentSessionsDataSource(apiClient),
    [injected, apiClient]
  );
}

export function useAgentSessionsDataSourceOptional(): AgentSessionsDataSource | null {
  const injected = useContext(AgentSessionsDataSourceContext);
  const apiClient = useApiClientOptional();
  return useMemo(
    () =>
      injected ??
      (apiClient ? createHttpAgentSessionsDataSource(apiClient) : null),
    [injected, apiClient]
  );
}

export function useAgentSessionsDataSourceScope(): string {
  return (
    useContext(AgentSessionsDataSourceContext)?.scope ?? HTTP_DATA_SOURCE_SCOPE
  );
}
