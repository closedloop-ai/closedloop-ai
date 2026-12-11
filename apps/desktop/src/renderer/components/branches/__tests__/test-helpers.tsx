import {
  BranchStatus,
  type BranchRow as WireBranchRow,
} from "@repo/api/src/types/branch";
import {
  Surface,
  type SurfaceAnalyticsCapture,
} from "@repo/api/src/types/surface-analytics";
import type { BranchesDataSource } from "@repo/app/branches/data-source/branches-data-source";
import type { ApiAdapter } from "@repo/app/shared/api/api-adapter";
import { ApiAdapterProvider } from "@repo/app/shared/api/provider";
import { AuthAdapterProvider } from "@repo/app/shared/auth/provider";
import { createStaticAuthAdapter } from "@repo/app/shared/auth/static-auth-adapter";
import type { FeatureFlagAdapter } from "@repo/app/shared/feature-flags/feature-flag-adapter";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { SurfaceAnalyticsProvider } from "@repo/app/shared/observability/surface-analytics-context";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type RenderResult, render } from "@testing-library/react";
import { BranchesView } from "../branches-view";

export const inertApiAdapter: ApiAdapter = {
  resolveApiOrigin: () => "http://test.local",
  fetch: () => Promise.reject(new Error("no remote REST API in tests")),
};

export const wireRow: WireBranchRow = {
  id: "owner%2Frepo::feature",
  branchName: "feature/x",
  baseBranch: "main",
  repoFullName: "owner/repo",
  owner: "alice",
  status: BranchStatus.Open,
  prNumber: 42,
  prTitle: "Add x",
  prState: "OPEN",
  prUrl: "https://github.com/owner/repo/pull/42",
  multiPrWarning: false,
  checksStatus: null,
  checksPassed: null,
  checksTotal: null,
  reviewDecision: null,
  ahead: null,
  behind: null,
  additions: null,
  deletions: null,
  filesChanged: null,
  estimatedCostUsd: null,
  lastActivityAt: "2026-06-17T12:00:00.000Z",
  sessionIds: ["s1"],
};

export function renderView(
  dataSource: BranchesDataSource,
  queryClient: QueryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Number.POSITIVE_INFINITY },
    },
  }),
  enabledFlags: string[] = [],
  initialPath = "/branches",
  isActive = true,
  featureFlagAdapter?: FeatureFlagAdapter,
  surfaceAnalyticsCapture: SurfaceAnalyticsCapture = noopSurfaceAnalyticsCapture
): RenderResult & {
  queryClient: QueryClient;
  setActive: (next: boolean) => void;
} {
  installConnectedGitHubStatusFallback();
  const tree = (active: boolean) => (
    <QueryClientProvider client={queryClient}>
      <AuthAdapterProvider adapter={createStaticAuthAdapter()}>
        <ApiAdapterProvider adapter={inertApiAdapter}>
          <FeatureFlagAdapterProvider
            adapter={
              featureFlagAdapter ??
              createStaticFeatureFlagAdapter({
                enabledFlags: [...enabledFlags],
              })
            }
          >
            <NavigationProvider
              adapter={createMemoryNavigation({ initialPath }).adapter}
            >
              <SurfaceAnalyticsProvider
                capture={surfaceAnalyticsCapture}
                surface={Surface.Desktop}
              >
                <BranchesView dataSource={dataSource} isActive={active} />
              </SurfaceAnalyticsProvider>
            </NavigationProvider>
          </FeatureFlagAdapterProvider>
        </ApiAdapterProvider>
      </AuthAdapterProvider>
    </QueryClientProvider>
  );
  const result = render(tree(isActive));
  return {
    ...result,
    queryClient,
    setActive: (next: boolean) => result.rerender(tree(next)),
  };
}

function installConnectedGitHubStatusFallback(): void {
  if (window.desktopApi?.getGitHubIntegrationStatus) {
    return;
  }
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      ...window.desktopApi,
      getGitHubIntegrationStatus: () => Promise.resolve({ connected: true }),
    },
  });
}

function noopSurfaceAnalyticsCapture(): void {}
