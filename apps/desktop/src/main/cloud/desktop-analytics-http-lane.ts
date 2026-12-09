import { desktopAnalyticsCaptureApiResultValidator } from "@repo/api/src/types/desktop-analytics";
import {
  DESKTOP_PLUGIN_VERSION_HEADER,
  DesktopAnalyticsRestErrorCode,
} from "@repo/api/src/types/desktop-write-lane";
import { gatewayLog } from "../logging/gateway-logger.js";
import type { SessionFetchOptions } from "../util/api-response-utils.js";
import {
  extractApiErrorCode,
  postSessionJson,
  resolveSessionPostOutcome,
} from "../util/api-response-utils.js";
import type {
  DesktopAnalyticsEvent,
  ProtocolEnvelope,
} from "./cloud-protocol.js";

export const ANALYTICS_HTTP_REQUEST_TIMEOUT_MS = 10_000;

export const ANALYTICS_FEATURE_DISABLED_RECHECK_MS = 5 * 60 * 1000;

export const ANALYTICS_UNAVAILABLE_RECHECK_MS = 60 * 1000;

const ANALYTICS_PATH = "/desktop/analytics";
const LOG_SCOPE = "desktop-analytics-http";

export type DesktopAnalyticsLaneEvent = Omit<
  DesktopAnalyticsEvent,
  keyof ProtocolEnvelope
>;

export type DesktopAnalyticsHttpLaneOptions = SessionFetchOptions & {
  getPluginVersion: () => string;
  onUnauthorized?: () => void;
  now?: () => number;
};

export type DesktopAnalyticsSendOptions = {
  canStillSend?: () => boolean;
  aliasDistinctId?: string;
  onAliasDelivered?: () => void;
};

export type DesktopAnalyticsHttpLane = {
  send(
    event: DesktopAnalyticsLaneEvent,
    computeTargetId: string,
    sendOptions?: DesktopAnalyticsSendOptions
  ): void;
  sendPreAuth(event: DesktopAnalyticsLaneEvent, distinctId: string): void;
  flush(options: { timeoutMs: number }): Promise<void>;
  resetForSession(): void;
};

export function createDesktopAnalyticsHttpLane(
  options: DesktopAnalyticsHttpLaneOptions
): DesktopAnalyticsHttpLane {
  const now = options.now ?? Date.now;
  let suppressedUntilMs: number | null = null;
  let sessionGeneration = 0;
  let sessionAbort = new AbortController();
  let recheckInFlight = false;
  const inFlight = new Set<Promise<void>>();

  const deliver = async (
    event: DesktopAnalyticsLaneEvent,
    computeTargetId: string,
    generation: number,
    sendOptions?: DesktopAnalyticsSendOptions
  ): Promise<void> => {
    const path = `${ANALYTICS_PATH}?computeTargetId=${encodeURIComponent(computeTargetId)}`;
    const pluginVersion = options.getPluginVersion();
    const requestBody = sendOptions?.aliasDistinctId
      ? { ...event, distinctId: sendOptions.aliasDistinctId }
      : event;
    const outcome = await postSessionJson(options, path, requestBody, {
      headers: pluginVersion
        ? { [DESKTOP_PLUGIN_VERSION_HEADER]: pluginVersion }
        : undefined,
      timeoutMs: ANALYTICS_HTTP_REQUEST_TIMEOUT_MS,
      canStillSend:
        sendOptions?.canStillSend ?? (() => generation === sessionGeneration),
      signal: sendOptions?.canStillSend ? undefined : sessionAbort.signal,
    });

    const response = resolveSessionPostOutcome(outcome, {
      onUnauthorized: options.onUnauthorized,
      onTimeoutDrop: () =>
        gatewayLog.debug(
          LOG_SCOPE,
          "desktop analytics POST timed out; dropping best-effort event"
        ),
    });
    if (!response) {
      return;
    }

    const body: unknown = await response.json().catch(() => null);
    if (response.ok) {
      settleCapturedResponse(body, sendOptions);
      return;
    }

    const code = extractApiErrorCode(body);
    const suppression = resolveSuppressionVerdict(response.status, code);
    if (suppression) {
      if (generation === sessionGeneration) {
        suppressedUntilMs = now() + suppression.windowMs;
        gatewayLog.debug(LOG_SCOPE, suppression.message);
      }
      return;
    }
    gatewayLog.debug(
      LOG_SCOPE,
      `desktop analytics POST rejected: status=${response.status} code=${code ?? "none"}`
    );
  };

  const deliverPreAuth = async (
    event: DesktopAnalyticsLaneEvent,
    distinctId: string
  ): Promise<void> => {
    const apiOrigin = options.getApiOrigin();
    if (!apiOrigin) {
      return;
    }
    const pluginVersion = options.getPluginVersion();
    const response = await (options.fetch ?? fetch)(
      new URL(ANALYTICS_PATH, apiOrigin),
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(pluginVersion
            ? { [DESKTOP_PLUGIN_VERSION_HEADER]: pluginVersion }
            : {}),
        },
        body: JSON.stringify({ ...event, distinctId }),
        signal: AbortSignal.timeout(ANALYTICS_HTTP_REQUEST_TIMEOUT_MS),
      }
    );
    if (!response.ok) {
      gatewayLog.debug(
        LOG_SCOPE,
        `desktop analytics pre-auth POST rejected: status=${response.status}`
      );
    }
  };

  return {
    send(event, computeTargetId, sendOptions) {
      let isRecheckProbe = false;
      if (suppressedUntilMs !== null) {
        if (now() < suppressedUntilMs) {
          return;
        }
        if (recheckInFlight) {
          return;
        }
        recheckInFlight = true;
        isRecheckProbe = true;
      }
      const generation = sessionGeneration;
      const sendPromise = deliver(
        event,
        computeTargetId,
        generation,
        sendOptions
      )
        .catch((error) => {
          gatewayLog.debug(
            LOG_SCOPE,
            `desktop analytics POST failed unexpectedly: ${String(error)}`
          );
        })
        .finally(() => {
          inFlight.delete(sendPromise);
          if (!(isRecheckProbe && generation === sessionGeneration)) {
            return;
          }
          recheckInFlight = false;
          if (suppressedUntilMs !== null && now() >= suppressedUntilMs) {
            suppressedUntilMs = null;
          }
        });
      inFlight.add(sendPromise);
    },
    sendPreAuth(event, distinctId) {
      const sendPromise = deliverPreAuth(event, distinctId)
        .catch((error) => {
          gatewayLog.debug(
            LOG_SCOPE,
            `desktop analytics pre-auth POST failed: ${String(error)}`
          );
        })
        .finally(() => {
          inFlight.delete(sendPromise);
        });
      inFlight.add(sendPromise);
    },
    resetForSession() {
      suppressedUntilMs = null;
      recheckInFlight = false;
      sessionGeneration += 1;
      const previousSession = sessionAbort;
      sessionAbort = new AbortController();
      previousSession.abort();
    },
    async flush(flushOptions) {
      if (inFlight.size === 0) {
        return;
      }
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, flushOptions.timeoutMs);
      });
      try {
        await Promise.race([
          Promise.allSettled([...inFlight]).then(() => undefined),
          timeout,
        ]);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

function settleCapturedResponse(
  body: unknown,
  sendOptions?: DesktopAnalyticsSendOptions
): void {
  const parsed = desktopAnalyticsCaptureApiResultValidator.safeParse(body);
  if (!(parsed.success && parsed.data.success === true)) {
    gatewayLog.debug(
      LOG_SCOPE,
      "desktop analytics POST returned a 2xx with an unexpected body; dropping best-effort event"
    );
    return;
  }
  if (parsed.data.data.aliased === true) {
    sendOptions?.onAliasDelivered?.();
  }
}

type SuppressionVerdict = { windowMs: number; message: string };

function resolveSuppressionVerdict(
  status: number,
  code: string | null
): SuppressionVerdict | null {
  if (
    status === 403 &&
    code === DesktopAnalyticsRestErrorCode.FeatureDisabled
  ) {
    return {
      windowMs: ANALYTICS_FEATURE_DISABLED_RECHECK_MS,
      message: `desktop analytics disabled for this user by the server relay flag; suppressing sends for ${ANALYTICS_FEATURE_DISABLED_RECHECK_MS}ms`,
    };
  }
  if (
    status === 503 &&
    code === DesktopAnalyticsRestErrorCode.AnalyticsUnavailable
  ) {
    return {
      windowMs: ANALYTICS_UNAVAILABLE_RECHECK_MS,
      message: `desktop analytics feature flag was unavailable server-side; retrying in ${ANALYTICS_UNAVAILABLE_RECHECK_MS}ms`,
    };
  }
  return null;
}
