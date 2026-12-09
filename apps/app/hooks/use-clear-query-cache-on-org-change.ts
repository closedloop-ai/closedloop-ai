"use client";

import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

const CACHE_DIRTY = Symbol("query-cache-dirty");

const cacheOwnerOrgId = new WeakMap<QueryClient, string | typeof CACHE_DIRTY>();

export function useClearQueryCacheOnOrgChange(orgId: string | undefined): void {
  const queryClient = useQueryClient();

  useEffect(() => {
    clearQueryCacheOnOrgChange(queryClient, orgId);
  }, [queryClient, orgId]);
}

function clearQueryCacheOnOrgChange(
  queryClient: QueryClient,
  orgId: string | undefined
): void {
  const previousOwner = cacheOwnerOrgId.get(queryClient);
  if (previousOwner === orgId) {
    return;
  }

  if (orgId === undefined) {
    enterUnresolvedOrgWindow(queryClient, previousOwner);
    return;
  }

  if (previousOwner !== undefined) {
    queryClient.clear();
  }
  cacheOwnerOrgId.set(queryClient, orgId);
}

function enterUnresolvedOrgWindow(
  queryClient: QueryClient,
  previousOwner: string | typeof CACHE_DIRTY | undefined
): void {
  if (previousOwner === undefined || previousOwner === CACHE_DIRTY) {
    return;
  }

  queryClient.clear();
  cacheOwnerOrgId.set(queryClient, CACHE_DIRTY);
}
