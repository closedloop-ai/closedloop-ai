import type { BranchesQueryIdentity } from "@repo/app/branches/hooks/branch-query-keys";
import { makeQueryClient } from "@repo/app/shared/query/query-client";
import type { QueryClient } from "@tanstack/react-query";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from "react";
import { DesktopAuthStatus } from "../../shared/contracts";
import { useDesktopAuth } from "../shared-agent-sessions/desktop-auth-provider";
import type { DesktopAuthState } from "../types/desktop-api";

type DesktopBranchesConsumption = {
  queryClient: QueryClient | null;
  queryIdentity?: BranchesQueryIdentity;
  queryPolicy?: {
    refetchOnReconnect: boolean;
    refetchOnWindowFocus: boolean;
    staleTime?: number;
    networkMode?: "always";
  };
  useCanonicalCloudSource: boolean;
};

const DesktopBranchesConsumptionContext =
  createContext<DesktopBranchesConsumption>({
    queryClient: null,
    useCanonicalCloudSource: false,
  });

export function DesktopBranchesConsumptionProvider({
  readsCloud,
  children,
}: Readonly<{
  readsCloud: boolean;
  children: ReactNode;
}>) {
  const { state } = useDesktopAuth();
  const value = useDesktopBranchesConsumptionForAuth(state, readsCloud);
  return (
    <DesktopBranchesConsumptionContext.Provider value={value}>
      {children}
    </DesktopBranchesConsumptionContext.Provider>
  );
}

export function useDesktopBranchesConsumption(): DesktopBranchesConsumption {
  return useContext(DesktopBranchesConsumptionContext);
}

function useDesktopBranchesConsumptionForAuth(
  state: DesktopAuthState,
  readsCloud: boolean
): DesktopBranchesConsumption {
  const identityKey = canonicalBranchesIdentityKey(state);
  const useCanonicalCloudSource = identityKey !== null && readsCloud;
  const queryClientRef = useRef<QueryClient | null>(null);
  const priorIdentityKeyRef = useRef<string | null>(identityKey);
  if (!queryClientRef.current) {
    queryClientRef.current = createDesktopBranchesQueryClient();
  }
  if (priorIdentityKeyRef.current !== identityKey) {
    queryClientRef.current.clear();
    priorIdentityKeyRef.current = identityKey;
  }
  const queryIdentity = useMemo(
    () => ({
      cacheScope: useCanonicalCloudSource
        ? `desktop-cloud:${identityKey}`
        : DESKTOP_LOCAL_BRANCH_CACHE_SCOPE,
    }),
    [identityKey, useCanonicalCloudSource]
  );
  useEffect(() => {
    const queryClient = queryClientRef.current;
    queryClient?.mount();
    return () => queryClient?.unmount();
  }, []);
  return useMemo(
    () => ({
      queryClient: queryClientRef.current,
      queryIdentity,
      queryPolicy: useCanonicalCloudSource
        ? DESKTOP_CLOUD_BRANCH_QUERY_POLICY
        : DESKTOP_LOCAL_BRANCH_QUERY_POLICY,
      useCanonicalCloudSource,
    }),
    [queryIdentity, useCanonicalCloudSource]
  );
}

function canonicalBranchesIdentityKey(state: DesktopAuthState): string | null {
  if (
    state.status !== DesktopAuthStatus.Authenticated ||
    typeof state.userId !== "string" ||
    state.userId.length === 0 ||
    typeof state.organizationId !== "string" ||
    state.organizationId.length === 0
  ) {
    return null;
  }
  return JSON.stringify([state.userId, state.organizationId]);
}

function createDesktopBranchesQueryClient(): QueryClient {
  return makeQueryClient({
    refetchOnReconnect: true,
    refetchOnWindowFocus: false,
  });
}

const DESKTOP_LOCAL_BRANCH_CACHE_SCOPE = "desktop-local";
const DESKTOP_CLOUD_BRANCH_QUERY_POLICY = {
  refetchOnReconnect: false,
  refetchOnWindowFocus: true,
} as const;
const DESKTOP_LOCAL_BRANCH_QUERY_POLICY = {
  refetchOnReconnect: false,
  refetchOnWindowFocus: false,
  staleTime: Number.POSITIVE_INFINITY,
  networkMode: "always",
} as const;
