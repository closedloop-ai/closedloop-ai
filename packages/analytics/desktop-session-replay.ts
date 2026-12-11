import {
  BRANCH_FILE_DIFF_CLASS,
  DESKTOP_REPLAY_SNAPSHOT_PATH,
} from "@repo/api/src/types/desktop-session-replay-pilot";
import { SESSION_REPLAY_BLOCK_SELECTOR } from "@repo/design-system/lib/vocabulary/session-replay-block";
import posthog, {
  type BeforeSendFn,
  Compression,
  type PostHogConfig,
  type QueuedRequestWithOptions,
  type RemoteConfig,
} from "posthog-js/dist/module.full.no-external";
import { z } from "zod";
import { ANALYTICS_REDACTION_MARKER } from "./sensitive-query-params";

export const DESKTOP_REPLAY_PLACEHOLDER_TOKEN = "desktop-replay-keyless";

export type DesktopSessionReplayOptions = {
  apiHost: string;
  distinctId: string;
  recordIdRoutes: readonly string[];
};

export function startDesktopSessionReplay(
  options: DesktopSessionReplayOptions
): void {
  if (posthog.__loaded) {
    if (posthog.config.api_host === options.apiHost) {
      posthog.sessionManager?.resetSessionId();
      posthog.startSessionRecording();
    }
    return;
  }
  (
    globalThis as { _POSTHOG_REMOTE_CONFIG?: Record<string, unknown> }
  )._POSTHOG_REMOTE_CONFIG = {
    [DESKTOP_REPLAY_PLACEHOLDER_TOKEN]: {
      config: DESKTOP_REPLAY_REMOTE_CONFIG,
    },
  };
  posthog.init(DESKTOP_REPLAY_PLACEHOLDER_TOKEN, {
    api_host: options.apiHost,
    bootstrap: { distinctID: options.distinctId },
    persistence: "memory",
    advanced_disable_flags: true,
    disable_external_dependency_loading: true,
    remote_config_refresh_interval_ms: 0,
    autocapture: false,
    capture_pageview: false,
    capture_pageleave: false,
    capture_dead_clicks: false,
    capture_exceptions: false,
    capture_heatmaps: false,
    capture_performance: false,
    rageclick: false,
    disable_surveys: true,
    disable_product_tours: true,
    disable_conversations: true,
    disable_web_experiments: true,
    enable_recording_console_log: false,
    session_recording: {
      maskAllInputs: true,
      maskTextSelector: "*",
      blockSelector: DESKTOP_REPLAY_BLOCK_SELECTOR,
      recordHeaders: false,
      recordBody: false,
      maskCapturedNetworkRequestFn: (request) => ({
        ...request,
        name: request.name?.replace(URL_QUERY_AND_HASH, ""),
      }),
      compress_events: false,
    },
    before_send: keepMaskedSnapshotsOnly(
      options.recordIdRoutes.map((pattern) => pattern.split("/"))
    ),
  } satisfies Partial<PostHogConfig>);
  dropDiscardedSnapshotsOnSend();
}

const DESKTOP_REPLAY_REMOTE_CONFIG = {
  supportedCompression: [Compression.GZipJS],
  hasFeatureFlags: false,
  autocapture_opt_out: true,
  capturePerformance: false,
  heatmaps: false,
  surveys: false,
  sessionRecording: {
    endpoint: DESKTOP_REPLAY_SNAPSHOT_PATH,
    consoleLogRecordingEnabled: false,
    recordCanvas: false,
  },
} satisfies Partial<RemoteConfig>;

const MASKED_ATTRIBUTES = ["title", "aria-label"] as const;
const NON_WHITESPACE = /\S/g;
const URL_QUERY_AND_HASH = /[?#].*/s;
const jsonObjectSchema = z.record(z.string(), z.unknown());

function keepMaskedSnapshotsOnly(routes: RecordIdRoutes): BeforeSendFn {
  return (capture) =>
    capture?.event === "$snapshot"
      ? {
          ...capture,
          properties: {
            ...capture.properties,
            $snapshot_data: maskAttributeValues(
              capture.properties.$snapshot_data,
              routes
            ),
          },
        }
      : null;
}

function maskAttributeValues(value: unknown, routes: RecordIdRoutes): unknown {
  if (Array.isArray(value)) {
    return value.map((child) => maskAttributeValues(child, routes));
  }
  const object = jsonObjectSchema.safeParse(value);
  if (!object.success) {
    return value;
  }
  const masked = Object.fromEntries(
    Object.entries(object.data).map(([key, child]) => [
      key,
      maskAttributeValues(child, routes),
    ])
  );
  const attributes = jsonObjectSchema.safeParse(masked.attributes);
  if (attributes.success) {
    masked.attributes = maskNamedAttributes(attributes.data, routes);
  }
  return masked;
}

function maskNamedAttributes(
  attributes: Record<string, unknown>,
  routes: RecordIdRoutes
): Record<string, unknown> {
  const masked = { ...attributes };
  for (const name of MASKED_ATTRIBUTES) {
    const value = masked[name];
    if (typeof value === "string") {
      masked[name] = value.replace(NON_WHITESPACE, "*");
    }
  }
  if (typeof masked.href === "string") {
    masked.href = maskRecordIdSegments(masked.href, routes);
  }
  return masked;
}

export function stopDesktopSessionReplay(): void {
  posthog.stopSessionRecording();
}

export function discardDesktopSessionReplay(): void {
  if (!posthog.__loaded) {
    return;
  }
  posthog.stopSessionRecording();
  discardedThroughUuid = lastCapturedSnapshotUuid;
}

export function waitForSentDesktopReplayBatches(): Promise<void> {
  return Promise.all(unansweredBatches).then(() => undefined);
}

const DESKTOP_REPLAY_BLOCK_SELECTOR = `.sd3-trace, .st, pre, code, table.font-mono, .${BRANCH_FILE_DIFF_CLASS}, ${SESSION_REPLAY_BLOCK_SELECTOR}`;

const unansweredBatches = new Set<Promise<void>>();
let lastCapturedSnapshotUuid: string | null = null;
let discardedThroughUuid: string | null = null;
const snapshotEventSchema = z.object({
  uuid: z.string(),
  event: z.literal("$snapshot"),
});

function dropDiscardedSnapshotsOnSend(): void {
  posthog.on("eventCaptured", (event: unknown) => {
    const snapshot = snapshotEventSchema.safeParse(event);
    if (
      snapshot.success &&
      (lastCapturedSnapshotUuid === null ||
        snapshot.data.uuid > lastCapturedSnapshotUuid)
    ) {
      lastCapturedSnapshotUuid = snapshot.data.uuid;
    }
  });
  const send = posthog._send_request.bind(posthog);
  posthog._send_request = (request) => {
    const kept = withoutDiscardedSnapshots(request);
    if (kept) {
      send(willBeAnswered(kept) ? trackAnswer(kept) : kept);
    }
  };
}

function willBeAnswered(request: QueuedRequestWithOptions): boolean {
  return (
    request.transport !== "sendBeacon" &&
    !posthog.rateLimiter.isServerRateLimited(request.batchKey)
  );
}

function trackAnswer(
  request: QueuedRequestWithOptions
): QueuedRequestWithOptions {
  let answer: () => void = () => undefined;
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  unansweredBatches.add(answered);
  return {
    ...request,
    callback: (response) => {
      unansweredBatches.delete(answered);
      answer();
      request.callback?.(response);
    },
  };
}

function withoutDiscardedSnapshots(
  request: QueuedRequestWithOptions
): QueuedRequestWithOptions | null {
  const { data } = request;
  if (!Array.isArray(data)) {
    return isDiscardedSnapshot(data) ? null : request;
  }
  const kept = data.filter((event) => !isDiscardedSnapshot(event));
  if (kept.length === data.length) {
    return request;
  }
  return kept.length === 0 ? null : { ...request, data: kept };
}

function isDiscardedSnapshot(event: unknown): boolean {
  const snapshot = snapshotEventSchema.safeParse(event);
  return (
    snapshot.success &&
    discardedThroughUuid !== null &&
    snapshot.data.uuid <= discardedThroughUuid
  );
}

type RecordIdRoutes = readonly (readonly string[])[];

const HASH_ROUTE_HREF = /^([^#]*#)([^?]*)(.*)$/s;

function maskRecordIdSegments(href: string, routes: RecordIdRoutes): string {
  const match = HASH_ROUTE_HREF.exec(href);
  if (!match) {
    return href;
  }
  const [, beforePath, path, query] = match;
  const segments = path.split("/");
  const route = routes.find(
    (pattern) =>
      pattern.length === segments.length &&
      pattern.every((part, index) =>
        part.startsWith(":") ? segments[index] !== "" : part === segments[index]
      )
  );
  if (!route) {
    return href;
  }
  const maskedPath = segments
    .map((segment, index) =>
      route[index].startsWith(":") ? ANALYTICS_REDACTION_MARKER : segment
    )
    .join("/");
  return `${beforePath}${maskedPath}${query}`;
}
