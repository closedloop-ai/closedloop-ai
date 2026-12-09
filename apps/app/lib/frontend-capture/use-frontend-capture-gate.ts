"use client";

import {
  postHogFeatureFlagsEnabled,
  useAnalytics,
} from "@repo/analytics/client";
import {
  startWebSessionReplay,
  stopWebSessionReplay,
} from "@repo/analytics/session-replay";
import { isStaffEmail } from "@repo/api/src/types/staff-email";
import { useUser } from "@repo/auth/client";
import { useEffect } from "react";
import { useFeatureFlagsSettledForUser } from "@/components/feature-flags-settled";
import {
  disableDatadogRumStaffCapture,
  enableDatadogRumStaffCapture,
} from "@/lib/datadog-rum/staff-capture";

export function useFrontendCaptureGate(): void {
  const posthog = useAnalytics();
  const { user, isLoaded } = useUser();

  const flagsSettledForUser = useFeatureFlagsSettledForUser();

  const userId = user?.id;
  const staff = isStaffEmail(user?.primaryEmailAddress?.emailAddress);
  const enabled =
    postHogFeatureFlagsEnabled && isLoaded && flagsSettledForUser && !!userId;

  useEffect(() => {
    if (!(enabled && userId)) {
      return;
    }

    startWebSessionReplay(posthog);
    if (staff) {
      enableDatadogRumStaffCapture(userId);
    }

    return () => {
      stopWebSessionReplay(posthog);
      if (staff) {
        disableDatadogRumStaffCapture();
      }
    };
  }, [enabled, userId, staff, posthog]);
}
