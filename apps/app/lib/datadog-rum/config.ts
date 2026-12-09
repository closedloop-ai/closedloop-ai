import type { RumEvent, RumInitConfiguration } from "@datadog/browser-rum";
import { env } from "@/env";
import { appEnvironment } from "@/lib/environment";
import {
  isMeasuredLoadingTime,
  isPollInflatedLoadingTime,
  isPollInflatedLoadingType,
  RUM_POLL_INFLATED_LOAD_ATTRIBUTE,
} from "./poll-inflated-load";

const DEFAULT_SESSION_SAMPLE_RATE = 42;
const SESSION_REPLAY_SAMPLE_RATE = 0;

export type DatadogRumConfig = Pick<
  RumInitConfiguration,
  | "allowedTracingUrls"
  | "applicationId"
  | "beforeSend"
  | "clientToken"
  | "defaultPrivacyLevel"
  | "env"
  | "service"
  | "sessionReplaySampleRate"
  | "sessionSampleRate"
  | "site"
  | "trackLongTasks"
  | "trackResources"
  | "trackUserInteractions"
  | "traceSampleRate"
  | "version"
>;

export function getDatadogRumConfig(): DatadogRumConfig | null {
  const applicationId = env.NEXT_PUBLIC_DATADOG_RUM_APPLICATION_ID;
  const clientToken = env.NEXT_PUBLIC_DATADOG_RUM_CLIENT_TOKEN;
  const site = env.NEXT_PUBLIC_DATADOG_RUM_SITE;

  if (!(applicationId && clientToken && site)) {
    return null;
  }

  return {
    ...getDistributedTracingConfig(),
    applicationId,
    beforeSend: scrubDatadogRumEvent,
    clientToken,
    defaultPrivacyLevel: "mask-user-input",
    env: appEnvironment,
    service: "cl-app",
    sessionReplaySampleRate: SESSION_REPLAY_SAMPLE_RATE,
    sessionSampleRate: parseSampleRate(
      env.NEXT_PUBLIC_DATADOG_RUM_SESSION_SAMPLE_RATE,
      DEFAULT_SESSION_SAMPLE_RATE
    ),
    site,
    trackLongTasks: true,
    trackResources: true,
    trackUserInteractions: true,
    version: getDatadogRumVersion(),
  };
}

/**
 * Benign client-side error signatures dropped before reaching Datadog RUM
 * (FEA-2404). Each is non-actionable at the application-component level, so
 * suppressing at source keeps the real-prod `cl-app` `@type:error` baseline at
 * ~0 without masking genuine app errors — a novel/unlisted error class still
 * flows through. Matched by substring against the error message or stack.
 *
 * Kept narrow and per-class on purpose so the list is auditable against the
 * sibling monitor exclusions in FEA-2403.
 */
const BENIGN_ERROR_SIGNATURES: readonly string[] = [
  "NEXT_HTTP_ERROR_FALLBACK;404",
  "[Clerk UI] Component renderer did not mount within 10s",
  "Minified React error #418;",
];

function isBenignRumError(event: RumEvent): boolean {
  if (event.type !== "error" || !event.error) {
    return false;
  }
  const haystack = `${event.error.message ?? ""} ${event.error.stack ?? ""}`;
  return BENIGN_ERROR_SIGNATURES.some((signature) =>
    haystack.includes(signature)
  );
}

export function scrubDatadogRumEvent(event: RumEvent): boolean {
  if (
    event.type === "view" &&
    isPollInflatedLoadingType(event.view.loading_type) &&
    isMeasuredLoadingTime(event.view.loading_time)
  ) {
    event.context = {
      ...event.context,
      [RUM_POLL_INFLATED_LOAD_ATTRIBUTE]: isPollInflatedLoadingTime(
        event.view.loading_time
      ),
    };
  }

  if (event.type === "action" && !staffCaptureEnabled) {
    return false;
  }

  if (event.type === "resource" && event.resource) {
    const parsed = tryParseUrl(event.resource.url);
    if (
      parsed &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    ) {
      return false;
    }
  }

  if (isBenignRumError(event)) {
    return false;
  }

  return true;
}

export function getDatadogRumVersion(): string {
  return (
    process.env.NEXT_PUBLIC_DATADOG_RUM_BUILD_VERSION ??
    process.env.NEXT_PUBLIC_DATADOG_RUM_VERSION ??
    "unknown"
  );
}

function parseSampleRate(value: string | undefined, fallback: number): number {
  if (value === undefined) {
    return fallback;
  }

  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }

  return Math.min(100, Math.max(0, parsed));
}

function tryParseUrl(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

let staffCaptureEnabled = false;

export function setDatadogRumStaffCapture(enabled: boolean): void {
  staffCaptureEnabled = enabled;
}

export function isDatadogRumStaffCaptureEnabled(): boolean {
  return staffCaptureEnabled;
}

const DEFAULT_TRACE_SAMPLE_RATE = 10;

function getDistributedTracingConfig(): Pick<
  DatadogRumConfig,
  "allowedTracingUrls" | "traceSampleRate"
> {
  if (process.env.NEXT_PUBLIC_DATADOG_RUM_TRACING_ENABLED !== "1") {
    return {};
  }

  const apiOrigin = env.NEXT_PUBLIC_API_URL;
  if (!apiOrigin) {
    return {};
  }

  return {
    allowedTracingUrls: [
      { match: apiOrigin, propagatorTypes: ["tracecontext"] },
    ],
    traceSampleRate: parseSampleRate(
      process.env.NEXT_PUBLIC_DATADOG_RUM_TRACE_SAMPLE_RATE,
      DEFAULT_TRACE_SAMPLE_RATE
    ),
  };
}
