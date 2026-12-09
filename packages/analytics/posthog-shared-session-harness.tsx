import { render } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import type { BrowserAnalyticsContext } from "./browser-context";
import {
  postHogPersistenceName,
  type StoredSession,
} from "./posthog-shared-session";

export const SHARED_SESSION_TOKEN = "phc_iss12559_shared_session";
export const SHARED_SESSION_NAME = postHogPersistenceName(SHARED_SESSION_TOKEN);
export const SHARED_COOKIE_DOMAIN = ".closedloop.ai";

export const NOW = 1_760_000_000_000;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export const STALE_LOCAL_SESSION: StoredSession = [
  NOW - 2 * HOUR,
  "0199a000-0000-7000-8000-00000000057a",
  NOW - 3 * HOUR,
];

export const SHARED_COOKIE_SESSION: StoredSession = [
  NOW - MINUTE,
  "0199a000-0000-7000-8000-0000000005ed",
  NOW - 20 * MINUTE,
];

export const MIDDLEWARE_SEED_SESSION: StoredSession = [
  NOW - 30 * 24 * HOUR,
  "0199a000-0000-7000-8000-00000000005d",
  NOW - 30 * 24 * HOUR,
];

export type ProbeEvent = {
  event: string;
  sessionId: unknown;
  distinctId: unknown;
};

export const probeEvents: ProbeEvent[] = [];

export const SHARED_SESSION_TRANSPORT = {
  before_send: <
    TEvent extends {
      event: string;
      properties: Record<string, unknown>;
    } | null,
  >(
    event: TEvent
  ) => {
    if (event) {
      probeEvents.push({
        event: event.event,
        sessionId: event.properties.$session_id,
        distinctId: event.properties.distinct_id,
      });
    }
    return event;
  },
  capture_pageview: false,
  persistence: "localStorage+cookie",
  request_batching: false,
  disable_compression: true,
  disable_surveys: true,
  disable_external_dependency_loading: true,
  advanced_disable_flags: true,
  advanced_disable_decide: true,
  autocapture: false,
  capture_pageleave: false,
  capture_performance: false,
} as const;

export async function shippedPostHogNext(): Promise<Record<string, unknown>> {
  const shipped = await import(
    "./node_modules/@posthog/next/dist/client/ClientPostHogProvider.js"
  );
  const { usePostHog } = await import("posthog-js/react");
  type ShippedOptions = Parameters<
    typeof shipped.ClientPostHogProvider
  >[0]["options"];
  return {
    usePostHog,
    PostHogProvider: ({
      clientOptions,
      children,
    }: {
      clientOptions?: ShippedOptions;
      children: ReactNode;
    }) =>
      createElement(shipped.ClientPostHogProvider, {
        apiKey: SHARED_SESSION_TOKEN,
        options: { ...clientOptions, ...SHARED_SESSION_TRANSPORT },
        children,
      }),
  };
}

export const providerDependencyMocks = {
  keys: () => ({
    isValidGaMeasurementId: () => false,
    keys: () => ({
      NEXT_PUBLIC_GA_MEASUREMENT_ID: undefined,
      NEXT_PUBLIC_POSTHOG_KEY: SHARED_SESSION_TOKEN,
      NEXT_PUBLIC_VERCEL_ANALYTICS_ENABLED: undefined,
    }),
  }),
  navigation: () => ({
    usePathname: () => "/",
    useSearchParams: () => new URLSearchParams(),
  }),
};

export function setPostHogCookie(
  record: Record<string, unknown>,
  domain?: string
): void {
  const scope = domain ? `; domain=${domain}` : "";
  // biome-ignore lint/suspicious/noDocumentCookie: jsdom has no Cookie Store API, and posthog-js reads `document.cookie`.
  globalThis.document.cookie = `${SHARED_SESSION_NAME}=${encodeURIComponent(
    JSON.stringify(record)
  )}; path=/${scope}`;
}

export function setLocalRecord(record: Record<string, unknown>): void {
  globalThis.localStorage.setItem(SHARED_SESSION_NAME, JSON.stringify(record));
}

export function readLocalRecord(): Record<string, unknown> {
  return JSON.parse(
    globalThis.localStorage.getItem(SHARED_SESSION_NAME) ?? "{}"
  );
}

export function readPostHogCookies(): Record<string, unknown>[] {
  const prefix = `${SHARED_SESSION_NAME}=`;
  return globalThis.document.cookie
    .split("; ")
    .filter((pair) => pair.startsWith(prefix))
    .map((pair) => JSON.parse(decodeURIComponent(pair.slice(prefix.length))));
}

export async function captureThroughProvider(
  context: BrowserAnalyticsContext,
  eventName: string
): Promise<ProbeEvent> {
  const { AnalyticsProvider } = await import("./provider");
  const { default: posthog } = await import("posthog-js");
  render(
    <AnalyticsProvider context={context}>
      <div>Page</div>
    </AnalyticsProvider>
  );
  posthog.capture(eventName);
  const probe = probeEvents.find((event) => event.event === eventName);
  if (!probe) {
    throw new Error(`posthog-js captured no ${eventName} event`);
  }
  return probe;
}

export const MARKETING_LOCAL_IDENTITY = {
  distinct_id: "anon-marketing",
  $device_id: "anon-marketing",
  $user_state: "anonymous",
} as const;

export const APP_LOCAL_IDENTITY = {
  distinct_id: "user-12559",
  $device_id: "anon-app",
  $user_state: "identified",
} as const;

export function arrangeAppToMarketingHop(): void {
  setLocalRecord({ ...MARKETING_LOCAL_IDENTITY, $sesid: STALE_LOCAL_SESSION });
  setPostHogCookie(
    { ...APP_LOCAL_IDENTITY, $sesid: SHARED_COOKIE_SESSION },
    SHARED_COOKIE_DOMAIN
  );
}

export const MIDDLEWARE_SEED_IDENTITY = {
  distinct_id: "anon-app-seed",
  $device_id: "anon-app-seed",
  $user_state: "anonymous",
} as const;

export function arrangeMarketingToAppHop(): void {
  globalThis.sessionStorage.setItem(
    `ph_${SHARED_SESSION_TOKEN}_window_id`,
    JSON.stringify("0199a000-0000-7000-8000-0000000000aa")
  );
  setPostHogCookie({
    ...MIDDLEWARE_SEED_IDENTITY,
    $sesid: MIDDLEWARE_SEED_SESSION,
  });
  setPostHogCookie(
    { ...MARKETING_LOCAL_IDENTITY, $sesid: SHARED_COOKIE_SESSION },
    SHARED_COOKIE_DOMAIN
  );
}
