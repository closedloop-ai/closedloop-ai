import type { DesktopAgentSessionsAck as CanonicalDesktopAgentSessionsAck } from "@repo/api/src/types/agent-session";
import { DesktopAnalyticsEventName as ApiDesktopAnalyticsEventName } from "@repo/api/src/types/desktop-analytics";
import {
  type CloudSocketDegradedReason,
  CloudSocketState,
} from "../../shared/cloud-socket-error.js";

export type OnlineCloudSocketStatus = {
  state: typeof CloudSocketState.Online;
  targetId: string;

  mintingApiOrigin?: string;
};

export type CloudSocketStatus =
  | { state: typeof CloudSocketState.Idle }
  | OnlineCloudSocketStatus
  | {
      state: typeof CloudSocketState.Degraded;
      error: string;
      reason?: CloudSocketDegradedReason;
    }
  | { state: typeof CloudSocketState.Disabled; reason: string };

export const CLOUD_DISABLED_BY_USER_STATUS: CloudSocketStatus = {
  state: CloudSocketState.Disabled,
  reason: "Cloud connection disabled by user",
};

export type ProtocolVersion = "1";

export type ProtocolEnvelope = {
  protocolVersion: ProtocolVersion;
  messageId: string;
  timestamp: string;
};

export const DesktopAgentSessionsAckReason = {
  AckTimeout: "ack_timeout",
  FeatureDisabled: "feature_disabled",
  IngestionFailed: "ingestion_failed",

  RateLimited: "rate_limited",

  TargetNotOwned: "target_not_owned",

  TransportTimeout: "transport_timeout",
  TransportUnavailable: "transport_unavailable",

  Unauthenticated: "unauthenticated",
  ValidationFailed: "validation_failed",
} as const;

export type DesktopAgentSessionsAckReason =
  (typeof DesktopAgentSessionsAckReason)[keyof typeof DesktopAgentSessionsAckReason];

export type DesktopAgentSessionsAcceptedAck = Extract<
  CanonicalDesktopAgentSessionsAck,
  { accepted: true }
>;

export const UNKNOWN_ACK_REASON = "unknown_ack_reason" as const;

export type DesktopAgentSessionsAck =
  | DesktopAgentSessionsAcceptedAck
  | {
      accepted: false;
      reason: DesktopAgentSessionsAckReason | typeof UNKNOWN_ACK_REASON;

      detail?: string;

      unrecognizedReason?: string;

      retryAfterMs?: number;
    };

export const DesktopAnalyticsEventName = ApiDesktopAnalyticsEventName;
export type DesktopAnalyticsEventName = ApiDesktopAnalyticsEventName;

export interface DesktopAnalyticsEvent extends ProtocolEnvelope {
  event: DesktopAnalyticsEventName;
  properties?: Record<string, unknown>;
  occurredAt: string;
}

export function resolveOnlineComputeTargetId(
  status: CloudSocketStatus
): string | null {
  return status.state === CloudSocketState.Online ? status.targetId : null;
}
