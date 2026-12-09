"use client";

import { usePostHog } from "@posthog/next";
import type { PostHog } from "posthog-js/react";

export function PostHogConsentStoreGuard() {
  const posthog = usePostHog();
  if (posthog && !posthog.__loaded) {
    replaceConsentManager(posthog);
  }
  return null;
}

function replaceConsentManager(posthog: PostHog): void {
  const ConsentManager = posthog.consent.constructor as new (
    instance: PostHog
  ) => PostHog["consent"];
  posthog.consent = new ConsentManager(posthog);
}
