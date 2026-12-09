import type { AnalyticsClient } from "./client";

export function startWebSessionReplay(posthog: AnalyticsClient): void {
  try {
    posthog.startSessionRecording();
    posthog.set_config({ capture_dead_clicks: true });
  } catch {}
}

export function stopWebSessionReplay(posthog: AnalyticsClient): void {
  try {
    posthog.stopSessionRecording();
    posthog.set_config({ capture_dead_clicks: false });
  } catch {}
}
