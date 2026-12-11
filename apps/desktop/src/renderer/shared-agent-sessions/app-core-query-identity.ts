import { queryCacheScopeOf } from "@repo/app/shared/query/query-cache-scope";
import { setQueryCacheScope } from "@repo/app/shared/query/query-client";
import type { QueryClient } from "@tanstack/react-query";
import { useRef } from "react";

export function useAppCoreQueryIdentity(
  queryClient: QueryClient,
  userId: string | null,
  organizationId: string | null
): void {
  const scope = queryCacheScopeOf(userId, organizationId);
  const bound = useRef<{
    queryClient: QueryClient;
    scope: string | null;
  } | null>(null);
  const previous = bound.current;
  if (
    previous?.queryClient === queryClient &&
    previous.scope !== null &&
    previous.scope !== scope
  ) {
    queryClient.clear();
  }
  bound.current = { queryClient, scope };
  setQueryCacheScope(queryClient, scope);
}
