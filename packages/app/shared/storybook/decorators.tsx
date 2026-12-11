"use client";

import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import type { NavigationAdapter } from "@repo/navigation/navigation-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import {
  QueryClient,
  QueryClientProvider,
  type QueryKey,
} from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import type { ApiAdapter } from "../api/api-adapter";
import { ApiAdapterProvider } from "../api/provider";
import { AuthAdapterProvider } from "../auth/provider";
import { createStaticAuthAdapter } from "../auth/static-auth-adapter";
import { FeatureFlagAdapterProvider } from "../feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "../feature-flags/static-feature-flag-adapter";
import { createFixtureFetch, type FixtureRoute } from "./fixture-fetch";

type AppCoreStoryProvidersProps = {
  children: ReactNode;
  queryData?: ReadonlyArray<readonly [QueryKey, unknown]>;
  apiRoutes?: FixtureRoute[];
  enabledFlags?: readonly string[];
  navigationAdapter?: NavigationAdapter;
};

export function AppCoreStoryProviders({
  children,
  queryData = [],
  apiRoutes,
  enabledFlags,
  navigationAdapter,
}: AppCoreStoryProvidersProps) {
  const [apiAdapter] = useState<ApiAdapter>(() => ({
    resolveApiOrigin: () => "http://storybook.invalid",
    fetch: createFixtureFetch(apiRoutes),
  }));
  const [queryClient] = useState(() => {
    // ISS-15266: the default 5-minute gcTime arms a timer per cache entry that
    // keeps this client reachable after the story unmounts, so the serial
    // story sweep holds minutes of story caches live and slows on GC.
    const client = new QueryClient({
      defaultOptions: {
        queries: {
          retry: false,
          staleTime: Number.POSITIVE_INFINITY,
          gcTime: Number.POSITIVE_INFINITY,
        },
        mutations: {
          gcTime: Number.POSITIVE_INFINITY,
        },
      },
    });
    for (const [key, data] of queryData) {
      client.setQueryData(key, data);
    }
    return client;
  });
  const [ownNavigation] = useState(() =>
    createMemoryNavigation({ orgSlug: "org-test" })
  );
  const navigation = navigationAdapter ?? ownNavigation.adapter;
  const [featureFlagAdapter] = useState(() =>
    createStaticFeatureFlagAdapter({ enabledFlags })
  );

  return (
    <QueryClientProvider client={queryClient}>
      <NavigationProvider adapter={navigation}>
        <AuthAdapterProvider adapter={createStaticAuthAdapter()}>
          <FeatureFlagAdapterProvider adapter={featureFlagAdapter}>
            <ApiAdapterProvider adapter={apiAdapter}>
              {children}
            </ApiAdapterProvider>
          </FeatureFlagAdapterProvider>
        </AuthAdapterProvider>
      </NavigationProvider>
    </QueryClientProvider>
  );
}
