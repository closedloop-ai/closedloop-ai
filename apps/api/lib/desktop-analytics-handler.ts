import type { JsonValue } from "@repo/api/src/types/common";
import { DesktopAnalyticsAttributionModel } from "@repo/api/src/types/desktop-analytics";
import { log } from "@repo/observability/log";
import {
  DESKTOP_ANALYTICS_SOCKET_EVENT,
  type DesktopAnalyticsAck,
  DesktopAnalyticsAckReason,
  parseDesktopAnalyticsPayload,
} from "./desktop-analytics-schema";
import { FixedWindowRateLimiter } from "./fixed-window-rate-limiter";

export type DesktopAnalyticsHandlerContext = {
  organizationId: string;
  userId: string;
  clerkUserId?: string | null;
  targetId: string;
  pluginVersion?: string;
};

export type DesktopAnalyticsCaptureInput = {
  event: string;
  distinctId: string;
  properties: Record<string, JsonValue>;
};

export type DesktopAnalyticsHandlerDeps = {
  capture: (input: DesktopAnalyticsCaptureInput) => void | Promise<void>;
  alias?: (input: {
    distinctId: string;
    alias: string;
  }) => void | Promise<void>;
  rateLimiter?: DesktopAnalyticsRateLimiter;
  now?: () => number;
};

export class DesktopAnalyticsRateLimiter extends FixedWindowRateLimiter {}

const defaultRateLimiter = new DesktopAnalyticsRateLimiter();

export async function handleDesktopAnalyticsEvent(
  payload: unknown,
  context: DesktopAnalyticsHandlerContext,
  deps: DesktopAnalyticsHandlerDeps
): Promise<DesktopAnalyticsAck> {
  const parsed = parseDesktopAnalyticsPayload(payload);
  if (!parsed.ok) {
    log.warn("Desktop analytics validation failed", {
      event: DESKTOP_ANALYTICS_SOCKET_EVENT,
      computeTargetId: context.targetId,
      reason: parsed.reason,
    });
    return {
      accepted: false,
      reason: DesktopAnalyticsAckReason.ValidationFailed,
    };
  }

  const clerkUserId = toNonEmptyString(context.clerkUserId);
  if (!clerkUserId) {
    log.warn("Desktop analytics missing gateway-owner Clerk identity", {
      event: parsed.payload.event,
      computeTargetId: context.targetId,
      organizationId: context.organizationId,
    });
    return {
      accepted: false,
      reason: DesktopAnalyticsAckReason.ValidationFailed,
    };
  }

  const rateLimiter = deps.rateLimiter ?? defaultRateLimiter;
  if (
    !rateLimiter.attempt(
      buildRateLimitKey(context, clerkUserId),
      deps.now?.() ?? Date.now()
    )
  ) {
    return {
      accepted: false,
      reason: DesktopAnalyticsAckReason.RateLimited,
    };
  }

  let aliased: boolean | undefined;
  if (parsed.payload.distinctId && deps.alias) {
    try {
      await deps.alias({
        distinctId: clerkUserId,
        alias: parsed.payload.distinctId,
      });
      aliased = true;
    } catch (error) {
      aliased = false;
      log.warn("Desktop analytics alias emission failed", {
        event: parsed.payload.event,
        computeTargetId: context.targetId,
        error,
      });
    }
  }

  try {
    await deps.capture({
      event: parsed.payload.event,
      distinctId: clerkUserId,
      properties: {
        ...parsed.payload.properties,
        occurred_at: parsed.payload.occurredAt,
        origin: "desktop",
        desktop_attribution_model:
          DesktopAnalyticsAttributionModel.GatewayOwner,
        organization_id: context.organizationId,
        compute_target_id: context.targetId,
        ...(context.pluginVersion
          ? { code_plugin_version: context.pluginVersion }
          : {}),
      },
    });
  } catch (error) {
    log.warn("Desktop analytics PostHog forwarding failed", {
      event: parsed.payload.event,
      computeTargetId: context.targetId,
      organizationId: context.organizationId,
      error,
    });
    return {
      accepted: false,
      reason: DesktopAnalyticsAckReason.CaptureFailed,
    };
  }

  return aliased === undefined
    ? { accepted: true }
    : { accepted: true, aliased };
}

export type DesktopAnalyticsPreAuthHandlerDeps = {
  capture: (input: DesktopAnalyticsCaptureInput) => void | Promise<void>;
  rateLimiter?: DesktopAnalyticsRateLimiter;
  globalRateLimiter?: DesktopAnalyticsRateLimiter;
  now?: () => number;
};

const preAuthRateLimiter = new DesktopAnalyticsRateLimiter();

export const PRE_AUTH_GLOBAL_RATE_LIMIT_MAX_PER_WINDOW = 600;
const PRE_AUTH_GLOBAL_RATE_LIMIT_KEY = "preauth:global";
const preAuthGlobalRateLimiter = new DesktopAnalyticsRateLimiter({
  maxRequests: PRE_AUTH_GLOBAL_RATE_LIMIT_MAX_PER_WINDOW,
});

export async function handleDesktopAnalyticsPreAuthEvent(
  payload: unknown,
  deps: DesktopAnalyticsPreAuthHandlerDeps
): Promise<DesktopAnalyticsAck> {
  const parsed = parseDesktopAnalyticsPayload(payload);
  if (!parsed.ok) {
    log.warn("Desktop analytics pre-auth validation failed", {
      event: DESKTOP_ANALYTICS_SOCKET_EVENT,
      reason: parsed.reason,
    });
    return {
      accepted: false,
      reason: DesktopAnalyticsAckReason.ValidationFailed,
    };
  }

  const distinctId = parsed.payload.distinctId;
  if (!distinctId) {
    log.warn("Desktop analytics pre-auth payload missing distinct id", {
      event: parsed.payload.event,
    });
    return {
      accepted: false,
      reason: DesktopAnalyticsAckReason.ValidationFailed,
    };
  }

  const now = deps.now?.() ?? Date.now();
  const globalRateLimiter = deps.globalRateLimiter ?? preAuthGlobalRateLimiter;
  if (!globalRateLimiter.attempt(PRE_AUTH_GLOBAL_RATE_LIMIT_KEY, now)) {
    return {
      accepted: false,
      reason: DesktopAnalyticsAckReason.RateLimited,
    };
  }

  const rateLimiter = deps.rateLimiter ?? preAuthRateLimiter;
  if (!rateLimiter.attempt(`preauth:${distinctId}`, now)) {
    return {
      accepted: false,
      reason: DesktopAnalyticsAckReason.RateLimited,
    };
  }

  try {
    await deps.capture({
      event: parsed.payload.event,
      distinctId,
      properties: {
        ...parsed.payload.properties,
        occurred_at: parsed.payload.occurredAt,
        origin: "desktop",
        desktop_attribution_model:
          DesktopAnalyticsAttributionModel.PreAuthDistinctId,
      },
    });
  } catch (error) {
    log.warn("Desktop analytics pre-auth PostHog forwarding failed", {
      event: parsed.payload.event,
      error,
    });
    return {
      accepted: false,
      reason: DesktopAnalyticsAckReason.CaptureFailed,
    };
  }

  return { accepted: true };
}

function buildRateLimitKey(
  context: DesktopAnalyticsHandlerContext,
  clerkUserId: string
): string {
  return `direct:${context.organizationId}:${clerkUserId}:${context.targetId}`;
}

function toNonEmptyString(value: string | null | undefined): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function consumeDesktopAnalyticsPreAuthBudget(
  distinctId: string,
  now = Date.now()
): boolean {
  return (
    preAuthGlobalRateLimiter.attempt(PRE_AUTH_GLOBAL_RATE_LIMIT_KEY, now) &&
    preAuthRateLimiter.attempt(`preauth:${distinctId}`, now)
  );
}
