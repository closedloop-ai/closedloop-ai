"use client";

import {
  queryCacheScopeOf,
  useQueryCacheScope,
} from "@repo/app/shared/query/query-cache-scope";
import { useAuth } from "@repo/auth/client";

export function QueryCacheScopeBinding() {
  const { userId, orgId } = useAuth();
  useQueryCacheScope(queryCacheScopeOf(userId, orgId));
  return null;
}
