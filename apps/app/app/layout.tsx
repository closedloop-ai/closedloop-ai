import { Surface } from "@repo/api/src/types/surface-analytics";
import { env } from "@/env";
import { bootstrapsFeatureFlags } from "@/lib/analytics/feature-flag-bootstrap";
import { resolvePinnedFeatureFlags } from "@/lib/analytics/pinned-feature-flags";
import { AppSurfaceAnalyticsProvider } from "@/lib/analytics/surface-analytics-adapter";
import { resolvePreconnectApiOrigin } from "@/lib/api-origin";
import { AppCoreAdapterProvider } from "@/lib/app-core-adapters";
import { DatadogRouteViewTracker } from "@/lib/datadog-rum/route-view-tracker";
import { resolveApiDeploymentPin } from "@/lib/deployment-pin";
import { appEnvironment, envIconPath } from "@/lib/environment";
import { AppNavigationProvider } from "@/lib/navigation/next-adapter";
import { QueryCacheScopeBinding } from "@/lib/query-cache-scope-binding";
import { QueryProvider } from "@/lib/query-client";
import { RootAuthProvider } from "@/lib/root-auth-provider";
import { isRootLayoutFailureValidationRequest } from "@/lib/root-layout-failure-validation";
import "./styles.css";
import { POSTHOG_INGEST_PATH } from "@repo/analytics/posthog-ingest-proxy";
import { AnalyticsProvider } from "@repo/analytics/provider";
import {
  isLocalTrustedAuthActive,
  resolveLocalTrustedIdentity,
} from "@repo/auth/auth-mode";
import { DesignSystemProvider } from "@repo/design-system";
import { fonts } from "@repo/design-system/lib/fonts";
import type { Metadata, Viewport } from "next";
import { Silkscreen } from "next/font/google";
import { headers } from "next/headers";
import type { ReactNode } from "react";

const silkscreen = Silkscreen({
  variable: "--font-pixel",
  subsets: ["latin"],
  weight: ["400", "700"],
});

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Closedloop.ai",
  icons: {
    icon: envIconPath[appEnvironment],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

type RootLayoutProperties = {
  readonly children: ReactNode;
};

const RootLayout = async ({ children }: RootLayoutProperties) => {
  if (
    isRootLayoutFailureValidationRequest(
      env.ERROR_BOUNDARY_VALIDATION_ROUTE_ENABLED,
      await headers()
    )
  ) {
    throw new Error("ISS-10078 root layout failure validation");
  }
  const nonce = env.CSP_ENABLED
    ? ((await headers()).get("x-nonce") ?? undefined)
    : undefined;
  const browserApiOrigin = resolvePreconnectApiOrigin(
    (await headers()).get("host")
  );

  const apiDeploymentId = await resolveApiDeploymentPin();
  const pinnedFeatureFlags = await resolvePinnedFeatureFlags();
  const localTrustedAuthIdentity = isLocalTrustedAuthActive()
    ? resolveLocalTrustedIdentity()
    : null;

  return (
    <html
      className={`${fonts} ${silkscreen.variable}`}
      lang="en"
      suppressHydrationWarning
    >
      <body className="overflow-hidden">
        {browserApiOrigin && (
          <link
            crossOrigin="anonymous"
            href={browserApiOrigin}
            rel="preconnect"
          />
        )}
        <DatadogRouteViewTracker />
        <QueryProvider>
          <AnalyticsProvider
            apiHost={POSTHOG_INGEST_PATH}
            apiOrigin={
              env.POSTHOG_TRACING_HEADERS_ENABLED === "false"
                ? null
                : browserApiOrigin
            }
            bootstrapFeatureFlags={bootstrapsFeatureFlags(
              env.E2E_SUPPRESS_FEATURE_FLAG_BOOTSTRAP,
              env.NEXT_PUBLIC_APP_ENVIRONMENT,
              env.NEXT_PUBLIC_APP_URL
            )}
            context={{ surface: Surface.Web, environment: appEnvironment }}
            nonce={nonce}
            trackPageViews
          >
            <AppSurfaceAnalyticsProvider>
              <DesignSystemProvider nonce={nonce}>
                <RootAuthProvider
                  localTrustedAuthIdentity={localTrustedAuthIdentity}
                  nonce={nonce}
                >
                  <QueryCacheScopeBinding />
                  <AppCoreAdapterProvider
                    apiDeploymentId={apiDeploymentId}
                    localTrustedAuthIdentity={localTrustedAuthIdentity}
                    pinnedFeatureFlags={pinnedFeatureFlags}
                  >
                    <AppNavigationProvider>{children}</AppNavigationProvider>
                  </AppCoreAdapterProvider>
                </RootAuthProvider>
              </DesignSystemProvider>
            </AppSurfaceAnalyticsProvider>
          </AnalyticsProvider>
        </QueryProvider>
      </body>
    </html>
  );
};

export default RootLayout;
