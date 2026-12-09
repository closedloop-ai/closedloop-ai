"use client";

import {
  useFeatureFlag,
  useFeatureFlagProductionValue,
} from "@repo/analytics/client";
import type { PinnedFeatureFlags } from "@repo/analytics/feature-flag-value";
import { PinnedFeatureFlagsProvider } from "@repo/analytics/pinned-feature-flags";
import { LOCAL_TRUSTED_CLIENT_TOKEN } from "@repo/api/src/types/local-trusted-auth";
import type { ApiAdapter } from "@repo/app/shared/api/api-adapter";
import { ApiAdapterProvider } from "@repo/app/shared/api/provider";
import type {
  AuthAdapter,
  AuthSnapshot,
  AuthTokenOptions,
} from "@repo/app/shared/auth/auth-adapter";
import { AuthAdapterProvider } from "@repo/app/shared/auth/provider";
import { createStaticAuthAdapter } from "@repo/app/shared/auth/static-auth-adapter";
import type { FeatureFlagAdapter } from "@repo/app/shared/feature-flags/feature-flag-adapter";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import type { LocalTrustedIdentity } from "@repo/auth/auth-mode";
import { useAuth, useOrganization, useSession } from "@repo/auth/client";
import { LocalTrustedIdentityProvider } from "@repo/auth/local-trusted-client";
import { useNavigation } from "@repo/navigation/use-navigation";
import { usePath } from "@repo/navigation/use-path";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { type ReactNode, useCallback, useMemo } from "react";
import { resolveApiOrigin } from "@/lib/api-origin";
import { WebDevModeProvider } from "@/lib/dev-mode/web-dev-mode-provider";
import { replaceOrgSlugSegment } from "@/lib/org-slug-path";
import { WebRealtimeHost } from "@/lib/realtime/web-realtime-host";

const clerkAuthAdapter: AuthAdapter = {
  useAuthSnapshot(): AuthSnapshot {
    const { isLoaded, userId, orgId, getToken } = useAuth();
    const getAuthToken = useCallback(
      (options?: AuthTokenOptions) =>
        options?.forceRefresh ? getToken({ skipCache: true }) : getToken(),
      [getToken]
    );
    return useMemo(
      () => ({
        isLoaded,
        userId: userId ?? null,
        orgId: orgId ?? null,
        getToken: getAuthToken,
      }),
      [isLoaded, userId, orgId, getAuthToken]
    );
  },
  useOrganizationIdentityResync() {
    const { organization } = useOrganization();
    const { session } = useSession();
    const pathname = usePath();
    const searchParams = useSearchParamsValue();
    const navigation = useNavigation();

    return useCallback(
      async (nextOrgSlug: string) => {
        await Promise.allSettled([organization?.reload(), session?.reload()]);

        const query = searchParams.toString();
        const suffix = query ? `?${query}` : "";
        const nextHref = `${replaceOrgSlugSegment(pathname, nextOrgSlug)}${suffix}`;

        if (nextHref !== `${pathname}${suffix}`) {
          navigation.replace(nextHref);
        }
      },
      [organization, session, pathname, searchParams, navigation]
    );
  },
};

export const posthogFeatureFlagAdapter: FeatureFlagAdapter = {
  useFeatureFlagEnabled: (key: string) => useFeatureFlag(key)?.enabled === true,
  useFeatureFlagResolved: (key: string) => useFeatureFlag(key) !== undefined,
  useFeatureFlagProductionValue: (key: string) =>
    useFeatureFlagProductionValue(key),
};

export function AppCoreAdapterProvider({
  children,
  apiDeploymentId,
  localTrustedAuthIdentity,
  pinnedFeatureFlags = null,
}: {
  children: ReactNode;
  apiDeploymentId?: string | null;
  localTrustedAuthIdentity?: LocalTrustedIdentity | null;
  pinnedFeatureFlags?: PinnedFeatureFlags | null;
}) {
  const apiAdapter = useMemo<ApiAdapter>(
    () => ({
      resolveApiOrigin: () => resolveApiOrigin(),
      deploymentId: apiDeploymentId ?? null,
    }),
    [apiDeploymentId]
  );
  const authAdapter = useMemo<AuthAdapter>(() => {
    if (!localTrustedAuthIdentity) {
      return clerkAuthAdapter;
    }
    return createStaticAuthAdapter({
      isLoaded: true,
      orgId: localTrustedAuthIdentity.orgId,
      userId: localTrustedAuthIdentity.userId,
      getToken: () => Promise.resolve(LOCAL_TRUSTED_CLIENT_TOKEN),
    });
  }, [localTrustedAuthIdentity]);

  return (
    <LocalTrustedIdentityProvider identity={localTrustedAuthIdentity ?? null}>
      <AuthAdapterProvider adapter={authAdapter}>
        <PinnedFeatureFlagsProvider flags={pinnedFeatureFlags}>
          <FeatureFlagAdapterProvider adapter={posthogFeatureFlagAdapter}>
            <ApiAdapterProvider adapter={apiAdapter}>
              <WebRealtimeHost>
                <WebDevModeProvider>{children}</WebDevModeProvider>
              </WebRealtimeHost>
            </ApiAdapterProvider>
          </FeatureFlagAdapterProvider>
        </PinnedFeatureFlagsProvider>
      </AuthAdapterProvider>
    </LocalTrustedIdentityProvider>
  );
}
