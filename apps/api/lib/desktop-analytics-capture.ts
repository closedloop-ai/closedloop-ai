import { analytics } from "@repo/analytics/server";
import type { DesktopAnalyticsCaptureInput } from "./desktop-analytics-handler";
import { assertDesktopAnalyticsCaptureConfigured } from "./desktop-analytics-sink-configured";

export function captureDesktopAnalytics(
  input: DesktopAnalyticsCaptureInput
): void {
  assertDesktopAnalyticsCaptureConfigured();
  analytics.capture(input);
}

export function aliasDesktopAnalytics(input: {
  distinctId: string;
  alias: string;
}): void {
  assertDesktopAnalyticsCaptureConfigured();
  analytics.alias(input);
}
