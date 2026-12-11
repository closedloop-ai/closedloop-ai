"use client";

import { usePostHog } from "@posthog/next";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef } from "react";
import { redactedSearchString } from "./redact-query-params";
import { reportClientFailure } from "./report-client-failure";

export function PostHogPageView() {
  return (
    <Suspense fallback={null}>
      <PageViewTracker />
    </Suspense>
  );
}

function PageViewTracker() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const posthog = usePostHog();
  const rawSearch = searchParams.toString();
  const lastPageView = useRef<{
    client: NonNullable<typeof posthog>;
    route: string;
  } | null>(null);

  useEffect(() => {
    if (!posthog) {
      return;
    }
    const route = `${pathname}?${rawSearch}`;
    if (
      lastPageView.current?.client === posthog &&
      lastPageView.current.route === route
    ) {
      return;
    }
    const search = redactedSearchString(new URLSearchParams(rawSearch));
    const currentUrl = absolutePageUrl(
      search ? `${pathname}?${search}` : pathname
    );
    if (!currentUrl) {
      return;
    }
    lastPageView.current = { client: posthog, route };
    try {
      posthog.capture("$pageview", { $current_url: currentUrl });
    } catch (error) {
      reportClientFailure(error);
    }
  }, [pathname, rawSearch, posthog]);

  return null;
}

function absolutePageUrl(path: string): string | undefined {
  if (globalThis.window === undefined) {
    return undefined;
  }
  return `${globalThis.window.location.origin}${path}`;
}
