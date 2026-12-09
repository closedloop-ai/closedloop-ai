"use client";

import { datadogRum } from "@datadog/browser-rum";
import { setDatadogRumStaffCapture } from "./config";

export function enableDatadogRumStaffCapture(userId: string): void {
  try {
    datadogRum.setUser({ id: userId });
    setDatadogRumStaffCapture(true);
  } catch {}
}

export function disableDatadogRumStaffCapture(): void {
  try {
    setDatadogRumStaffCapture(false);
    datadogRum.clearUser();
  } catch {}
}
