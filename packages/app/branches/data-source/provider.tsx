"use client";

import {
  type NetworkMode,
  type QueryClient,
  QueryClientContext,
  useQueryClient,
} from "@tanstack/react-query";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import { useApiClient } from "../../shared/api/use-api-client";
import { useApiClientOptional } from "../../shared/api/use-api-client-optional";
import type { BranchesQueryIdentity } from "../hooks/branch-query-keys";
import {
  type BranchesDataSource,
  createHttpBranchesDataSource,
  HTTP_BRANCHES_DATA_SOURCE_SCOPE,
} from "./branches-data-source";

export type BranchesQueryPolicy = {
  networkMode?: NetworkMode;
  refetchOnReconnect?: boolean;
  refetchOnWindowFocus?: boolean;
  staleTime?: number;
};

type BranchesDataSourceContextValue = {
  dataSource: BranchesDataSource;
  queryClient?: QueryClient;
  queryIdentity?: BranchesQueryIdentity;
  queryPolicy?: BranchesQueryPolicy;
};

const BranchesDataSourceContext =
  createContext<BranchesDataSourceContextValue | null>(null);

export function BranchesDataSourceProvider({
  dataSource,
  queryClient,
  queryIdentity,
  queryPolicy,
  children,
}: {
  dataSource: BranchesDataSource;
  queryClient?: QueryClient;
  queryIdentity?: BranchesQueryIdentity;
  queryPolicy?: BranchesQueryPolicy;
  children: ReactNode;
}) {
  const value = useMemo(
    () => ({ dataSource, queryClient, queryIdentity, queryPolicy }),
    [dataSource, queryClient, queryIdentity, queryPolicy]
  );
  return (
    <BranchesDataSourceContext.Provider value={value}>
      {children}
    </BranchesDataSourceContext.Provider>
  );
}

export function useBranchesDataSource(): BranchesDataSource {
  const injected = useContext(BranchesDataSourceContext);
  const apiClient = useApiClient();
  return useMemo(
    () => injected?.dataSource ?? createHttpBranchesDataSource(apiClient),
    [injected?.dataSource, apiClient]
  );
}

export function useBranchesDataSourceOptional(): BranchesDataSource | null {
  const injected = useContext(BranchesDataSourceContext);
  const apiClient = useApiClientOptional();
  return useMemo(() => {
    if (injected?.dataSource) {
      return injected.dataSource;
    }
    return apiClient ? createHttpBranchesDataSource(apiClient) : null;
  }, [injected?.dataSource, apiClient]);
}

export function useBranchesQueryContext(identity?: BranchesQueryIdentity): {
  queryClient: QueryClient;
  queryIdentity?: BranchesQueryIdentity;
  queryPolicy?: BranchesQueryPolicy;
} {
  const injected = useContext(BranchesDataSourceContext);
  const parentQueryClient = useQueryClient();
  return {
    queryClient: injected?.queryClient ?? parentQueryClient,
    queryIdentity: identity ?? injected?.queryIdentity,
    queryPolicy: injected?.queryPolicy,
  };
}

export function useBranchesInjectedQueryClient(): QueryClient | null {
  return useContext(BranchesDataSourceContext)?.queryClient ?? null;
}

export function useBranchesQueryContextOptional(
  identity?: BranchesQueryIdentity
): {
  queryClient: QueryClient | null;
  queryIdentity?: BranchesQueryIdentity;
  queryPolicy?: BranchesQueryPolicy;
} {
  const injected = useContext(BranchesDataSourceContext);
  const ambientQueryClient = useContext(QueryClientContext) ?? null;
  return {
    queryClient: injected?.queryClient ?? ambientQueryClient,
    queryIdentity: identity ?? injected?.queryIdentity,
    queryPolicy: injected?.queryPolicy,
  };
}

export function useBranchesDataSourceScope(): string {
  return (
    useContext(BranchesDataSourceContext)?.dataSource.scope ??
    HTTP_BRANCHES_DATA_SOURCE_SCOPE
  );
}
