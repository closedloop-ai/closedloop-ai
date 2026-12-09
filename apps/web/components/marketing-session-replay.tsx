"use client";

import {
  postHogFeatureFlagsEnabled,
  useAnalytics,
} from "@repo/analytics/client";
import {
  startWebSessionReplay,
  stopWebSessionReplay,
} from "@repo/analytics/session-replay";
import { useEffect } from "react";

export function MarketingSessionReplay() {
  const posthog = useAnalytics();

  useEffect(() => {
    if (!postHogFeatureFlagsEnabled) {
      return;
    }
    startWebSessionReplay(posthog);
    return () => {
      stopWebSessionReplay(posthog);
    };
  }, [posthog]);

  return null;
}
