"use client";

import {
  OnboardingAnalyticsEvent,
  type OnboardingAnalyticsPageName,
  OnboardingAnalyticsProperty,
} from "@repo/api/src/types/onboarding-analytics";
import type { SurfaceAnalyticsProperties } from "@repo/api/src/types/surface-analytics";
import { useEffect, useRef } from "react";
import { useSurfaceAnalytics } from "./surface-analytics-context";

export function usePageViewedEvent(
  pageName: OnboardingAnalyticsPageName,
  options?: {
    ready?: boolean;
    properties?: SurfaceAnalyticsProperties;
  }
): void {
  const { capture } = useSurfaceAnalytics();
  const emittedRef = useRef(false);
  const propertiesRef = useRef(options?.properties);
  propertiesRef.current = options?.properties;
  const ready = options?.ready ?? true;

  useEffect(() => {
    if (emittedRef.current || !ready) {
      return;
    }
    emittedRef.current = true;
    capture(OnboardingAnalyticsEvent.PageViewed, {
      ...propertiesRef.current,
      [OnboardingAnalyticsProperty.PageName]: pageName,
    });
  }, [capture, pageName, ready]);
}
