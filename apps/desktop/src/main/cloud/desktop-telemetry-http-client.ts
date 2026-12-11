import { DESKTOP_PLUGIN_VERSION_HEADER } from "@repo/api/src/types/desktop-write-lane";
import { gatewayLog } from "../logging/gateway-logger.js";
import type { DesktopTelemetryEvent } from "../telemetry/telemetry-protocol.js";
import type { SessionFetchOptions } from "../util/api-response-utils.js";
import {
  postSessionJson,
  resolveSessionPostOutcome,
} from "../util/api-response-utils.js";
import type { ProtocolEnvelope } from "./cloud-protocol.js";

export const TELEMETRY_HTTP_REQUEST_TIMEOUT_MS = 10_000;

const TELEMETRY_PATH = "/desktop/telemetry";
const LOG_SCOPE = "desktop-telemetry-http";

export type DesktopTelemetryLaneEvent = Omit<
  DesktopTelemetryEvent,
  keyof ProtocolEnvelope
>;

export type DesktopTelemetryHttpClientOptions = SessionFetchOptions & {
  getPluginVersion: () => string;
  onUnauthorized?: () => void;
};

export type DesktopTelemetryHttpClient = {
  send(
    event: DesktopTelemetryLaneEvent,
    computeTargetId: string
  ): Promise<void>;
  flush(options: { timeoutMs: number }): Promise<void>;
};

export function createDesktopTelemetryHttpClient(
  options: DesktopTelemetryHttpClientOptions
): DesktopTelemetryHttpClient {
  const inFlight = new Set<Promise<void>>();

  const deliver = async (
    event: DesktopTelemetryLaneEvent,
    computeTargetId: string
  ): Promise<void> => {
    const path = `${TELEMETRY_PATH}?computeTargetId=${encodeURIComponent(computeTargetId)}`;
    const pluginVersion = options.getPluginVersion();
    const outcome = await postSessionJson(options, path, event, {
      headers: pluginVersion
        ? { [DESKTOP_PLUGIN_VERSION_HEADER]: pluginVersion }
        : undefined,
      timeoutMs: TELEMETRY_HTTP_REQUEST_TIMEOUT_MS,
    });

    const response = resolveSessionPostOutcome(outcome, {
      onUnauthorized: options.onUnauthorized,
      onTimeoutDrop: () =>
        gatewayLog.debug(
          LOG_SCOPE,
          "desktop telemetry POST timed out; dropping fire-and-forget event"
        ),
    });
    if (!response) {
      return;
    }
    if (!response.ok) {
      gatewayLog.debug(
        LOG_SCOPE,
        `desktop telemetry POST rejected: status=${response.status}`
      );
    }
  };

  return {
    send(event, computeTargetId) {
      const sendPromise = deliver(event, computeTargetId)
        .catch((error) => {
          gatewayLog.debug(
            LOG_SCOPE,
            `desktop telemetry POST failed unexpectedly: ${String(error)}`
          );
        })
        .finally(() => {
          inFlight.delete(sendPromise);
        });
      inFlight.add(sendPromise);
      return sendPromise;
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
