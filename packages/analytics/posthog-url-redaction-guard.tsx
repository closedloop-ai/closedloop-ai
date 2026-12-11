"use client";

import { usePostHog } from "@posthog/next";
import { useEffect, useLayoutEffect } from "react";
import { installAnalyticsUrlRedaction } from "./posthog-url-redaction";

const useRedactionInstallEffect =
  globalThis.window === undefined ? useEffect : useLayoutEffect;

export function PostHogUrlRedactionGuard() {
  const posthog = usePostHog();

  useRedactionInstallEffect(() => {
    if (posthog) {
      installAnalyticsUrlRedaction(posthog);
    }
  }, [posthog]);

  return null;
}
