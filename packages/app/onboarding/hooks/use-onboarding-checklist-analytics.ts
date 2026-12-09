"use client";

import type {
  ChecklistItemId,
  OnboardingChecklistItem,
} from "@repo/api/src/types/onboarding";
import {
  OnboardingAnalyticsEvent,
  OnboardingAnalyticsProperty,
} from "@repo/api/src/types/onboarding-analytics";
import { useEffect, useRef } from "react";
import { useSurfaceAnalytics } from "../../shared/observability/surface-analytics-context";

export function useOnboardingChecklistCompletionEvents(
  items: readonly OnboardingChecklistItem[]
): void {
  const { capture } = useSurfaceAnalytics();
  const baselineRef = useRef<Map<ChecklistItemId, boolean> | null>(null);

  useEffect(() => {
    if (items.length === 0) {
      return;
    }
    if (baselineRef.current === null) {
      baselineRef.current = toCompletionMap(items);
      return;
    }
    const previous = baselineRef.current;
    const wasComplete = [...previous.values()].every(Boolean);
    let itemFlippedThisTick = false;
    for (const item of items) {
      if (item.completed && previous.get(item.id) === false) {
        itemFlippedThisTick = true;
        capture(OnboardingAnalyticsEvent.ChecklistItemCompleted, {
          [OnboardingAnalyticsProperty.ItemId]: item.id,
        });
      }
    }
    const completedCount = items.filter((item) => item.completed).length;

    if (
      itemFlippedThisTick &&
      !wasComplete &&
      completedCount === items.length
    ) {
      capture(OnboardingAnalyticsEvent.ChecklistCompleted, {
        [OnboardingAnalyticsProperty.ItemsCompletedCount]: completedCount,
      });
    }
    baselineRef.current = toCompletionMap(items);
  }, [capture, items]);
}

function toCompletionMap(
  items: readonly OnboardingChecklistItem[]
): Map<ChecklistItemId, boolean> {
  return new Map(items.map((item) => [item.id, item.completed]));
}
