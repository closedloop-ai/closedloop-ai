"use client";

import { useMemo } from "react";
import { useOptionalAuthSnapshot } from "../auth/use-auth-snapshot";
import { useWaitForLoaded } from "../auth/use-wait-for-auth-loaded";
import { type ApiClient, createApiClient } from "./create-api-client";
import { useApiAdapterOptional } from "./provider";

export function useApiClientOptional(): ApiClient | null {
  const adapter = useApiAdapterOptional();
  const { getToken, orgId, userId, isLoaded } = useOptionalAuthSnapshot();
  const waitForAuthLoaded = useWaitForLoaded(isLoaded);
  const resolveApiOrigin = adapter?.resolveApiOrigin;
  const doFetch = adapter?.fetch ?? globalThis.fetch;
  const deploymentId = adapter?.deploymentId;
  const honorsAbortSignal = adapter?.honorsAbortSignal ?? true;

  return useMemo(() => {
    if (!resolveApiOrigin) {
      return null;
    }
    return createApiClient({
      deploymentId,
      doFetch,
      getToken,
      honorsAbortSignal,
      orgId,
      resolveApiOrigin,
      userId,
      waitForAuthLoaded,
    });
  }, [
    getToken,
    userId,
    orgId,
    deploymentId,
    honorsAbortSignal,
    waitForAuthLoaded,
    resolveApiOrigin,
    doFetch,
  ]);
}
