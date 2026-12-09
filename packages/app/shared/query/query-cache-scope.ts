"use client";

import { useQueryClient } from "@tanstack/react-query";
import { setQueryCacheScope } from "./query-client";

export function queryCacheScopeOf(
  userId: string | null | undefined,
  organizationId: string | null | undefined
): string | null {
  if (!userId) {
    return null;
  }
  return JSON.stringify([userId, organizationId ?? null]);
}

export function useQueryCacheScope(scope: string | null): void {
  setQueryCacheScope(useQueryClient(), scope);
}
