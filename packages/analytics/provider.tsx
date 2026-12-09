import { GoogleAnalytics } from "@next/third-parties/google";
import { PostHogProvider } from "@posthog/next";
import { SESSION_REPLAY_BLOCK_SELECTOR } from "@repo/design-system/lib/vocabulary/session-replay-block";
import { Analytics as VercelAnalytics } from "@vercel/analytics/react";
import type { ReactNode } from "react";
import type { BrowserAnalyticsContext } from "./browser-context";
import { isValidGaMeasurementId, keys } from "./keys";
import { PostHogPageView } from "./page-view";
import { PostHogBundledExtensions } from "./posthog-bundled-extensions";
import { PostHogConsentStoreGuard } from "./posthog-consent-store-guard";
import { PostHogContextGuard } from "./posthog-context-guard";
import { PostHogPersistenceGuard } from "./posthog-persistence-guard";
import { PostHogSharedSessionGuard } from "./posthog-shared-session-guard";
import { PostHogUrlRedactionGuard } from "./posthog-url-redaction-guard";
import { SENSITIVE_QUERY_PARAMS } from "./sensitive-query-params";

type PostHogClientOptions = NonNullable<
  Parameters<typeof PostHogProvider>[0]["clientOptions"]
>;

const POSTHOG_CLIENT_DEFAULTS: PostHogClientOptions = {
  disable_external_dependency_loading: true,
  disable_session_recording: true,
  enable_recording_console_log: true,
  session_recording: {
    maskAllInputs: true,
    blockSelector: SESSION_REPLAY_BLOCK_SELECTOR,
  },
  mask_personal_data_properties: true,
  custom_personal_data_properties: [...SENSITIVE_QUERY_PARAMS],
};

type AnalyticsProviderProps = {
  context?: BrowserAnalyticsContext;
  apiOrigin?: string | null;
  apiHost?: string;
  bootstrapFeatureFlags?: boolean;
  trackPageViews?: boolean;
  nonce?: string;
  readonly children: ReactNode;
};

const {
  NEXT_PUBLIC_GA_MEASUREMENT_ID,
  NEXT_PUBLIC_POSTHOG_KEY,
  NEXT_PUBLIC_VERCEL_ANALYTICS_ENABLED,
} = keys();

export const AnalyticsProvider = ({
  context,
  apiOrigin,
  apiHost,
  bootstrapFeatureFlags,
  trackPageViews,
  nonce,
  children,
}: AnalyticsProviderProps) => {
  const vercelAnalyticsEnabled =
    NEXT_PUBLIC_VERCEL_ANALYTICS_ENABLED === "true";
  const gaEnabled = isValidGaMeasurementId(NEXT_PUBLIC_GA_MEASUREMENT_ID);

  return (
    <>
      {NEXT_PUBLIC_POSTHOG_KEY ? (
        <>
          <PostHogBundledExtensions />
          <PostHogConsentStoreGuard />
          <PostHogSharedSessionGuard token={NEXT_PUBLIC_POSTHOG_KEY} />
          <PostHogProvider
            bootstrapFlags={bootstrapFeatureFlags}
            clientOptions={postHogClientOptions(apiOrigin, apiHost)}
          >
            {context && <PostHogContextGuard context={context} />}
            <PostHogPersistenceGuard />
            <PostHogUrlRedactionGuard />
            {children}
            {trackPageViews && <PostHogPageView />}
          </PostHogProvider>
        </>
      ) : (
        children
      )}
      {vercelAnalyticsEnabled && <VercelAnalytics />}
      {gaEnabled && NEXT_PUBLIC_GA_MEASUREMENT_ID && (
        <GoogleAnalytics gaId={NEXT_PUBLIC_GA_MEASUREMENT_ID} nonce={nonce} />
      )}
    </>
  );
};

function postHogClientOptions(
  apiOrigin: string | null | undefined,
  apiHost: string | undefined
): PostHogClientOptions {
  const defaults = apiHost
    ? { ...POSTHOG_CLIENT_DEFAULTS, api_host: apiHost }
    : POSTHOG_CLIENT_DEFAULTS;
  if (!apiOrigin) {
    return defaults;
  }
  return {
    ...defaults,
    __add_tracing_headers: [new URL(apiOrigin).hostname],
  };
}
