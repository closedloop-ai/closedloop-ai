"use client";

import { useMemo } from "react";
import { useAuthSnapshot } from "../auth/use-auth-snapshot";
import { useWaitForAuthLoaded } from "../auth/use-wait-for-auth-loaded";
import { withFeatureFlagOverrides } from "../dev-tools/lib/feature-flag-overrides-fetch";
import { useIsDevModeOn } from "../feature-flags/dev-mode/dev-mode-provider";
import { createApiClient } from "./create-api-client";
import { useApiAdapter } from "./provider";

export function useApiClient() {
  const { getToken, orgId, userId } = useAuthSnapshot();
  const waitForAuthLoaded = useWaitForAuthLoaded();
  const {
    resolveApiOrigin,
    fetch: injectedFetch,
    deploymentId,
    honorsAbortSignal = true,
  } = useApiAdapter();
  const baseFetch = injectedFetch ?? globalThis.fetch;
  const isDevModeOn = useIsDevModeOn();
  const doFetch = useMemo(
    () => (isDevModeOn ? withFeatureFlagOverrides(baseFetch) : baseFetch),
    [isDevModeOn, baseFetch]
  );

  return useMemo(
    () =>
      createApiClient({
        getToken,
        userId,
        orgId,
        deploymentId,
        honorsAbortSignal,
        waitForAuthLoaded,
        resolveApiOrigin,
        doFetch,
      }),
    [
      getToken,
      userId,
      orgId,
      deploymentId,
      honorsAbortSignal,
      waitForAuthLoaded,
      resolveApiOrigin,
      doFetch,
    ]
  );
}
