"use client";

import { usePostHog } from "@posthog/next";
import type { BrowserAnalyticsContext } from "./browser-context";
import { installBrowserAnalyticsContext } from "./posthog-context";

export function PostHogContextGuard({
  context,
}: {
  context: BrowserAnalyticsContext;
}) {
  const client = usePostHog();
  if (globalThis.window !== undefined && client) {
    installBrowserAnalyticsContext(client, context);
  }
  return null;
}
