import { keys } from "@repo/analytics/keys";

const CAPTURE_SINK_CONFIGURED = Boolean(keys().NEXT_PUBLIC_POSTHOG_KEY);

export function assertDesktopAnalyticsCaptureConfigured(): void {
  if (!CAPTURE_SINK_CONFIGURED) {
    throw new Error(
      "PostHog capture sink is not configured (NEXT_PUBLIC_POSTHOG_KEY unset)"
    );
  }
}
