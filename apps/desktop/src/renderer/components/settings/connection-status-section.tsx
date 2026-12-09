import { Section } from "@closedloop-ai/design-system/components/ui/layout/section";
import { z } from "zod";
import type { CloudSyncBacklog } from "../../../shared/cloud-read-readiness-contract";
import { ConnectionSecurityMode } from "../../../shared/connection-security";
import type { CloudStatus } from "../../hooks/use-cloud-status";
import { CloudStatusKind } from "../../hooks/use-cloud-status";
import type {
  CloudSyncProgress,
  CloudSyncStatusTone,
} from "../../hooks/use-cloud-sync-progress";
import { describeCloudSyncStatus } from "../../hooks/use-cloud-sync-progress";

type ConnectionStatusSectionProps = {
  cloudConnectionEnabled: boolean | null;
  cloudStatus: CloudStatus | null;
  cloudSyncProgress: CloudSyncProgress | null;
  cloudSyncBacklog: CloudSyncBacklog;
  gatewayHealthy: unknown;
  gatewayPort: unknown;
  security: unknown;
  serverAlive: unknown;
};

const CloudConnectionTone = {
  Danger: "danger",
  Muted: "muted",
  Success: "success",
} as const;

type CloudConnectionTone =
  (typeof CloudConnectionTone)[keyof typeof CloudConnectionTone];

const CLOUD_CONNECTION_TONE_CLASS: Record<CloudConnectionTone, string> = {
  danger: "text-[var(--destructive)]",
  muted: "text-[var(--muted-foreground)]",
  success: "text-[var(--success)]",
};

const CLOUD_SYNC_TONE_CLASS: Record<CloudSyncStatusTone, string> = {
  pending: "text-[var(--warning)]",
  success: "text-[var(--success)]",
  warning: "text-[var(--warning)]",
  muted: "text-[var(--muted-foreground)]",
};

export function ConnectionStatusSection({
  cloudConnectionEnabled,
  cloudStatus,
  cloudSyncBacklog,
  cloudSyncProgress,
  gatewayHealthy,
  gatewayPort,
  security,
  serverAlive,
}: ConnectionStatusSectionProps) {
  const cloudConnection = describeCloudConnectionStatus(
    cloudConnectionEnabled,
    cloudStatus
  );
  const cloudSyncStatus = describeCloudSyncStatus(
    cloudSyncProgress,
    cloudSyncBacklog
  );
  const gatewayHealth = describeGatewayHealth(gatewayHealthy, serverAlive);

  return (
    <Section
      description="A live snapshot of the gateway's health and port, the cloud link, and security mode. Check here to confirm the desktop is reachable when remote sessions won't connect."
      title="Connection Status"
    >
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        <div>
          <p className="text-[var(--muted-foreground)] text-xs">Gateway</p>
          <p
            className="flex items-center gap-1.5 font-semibold text-sm"
            title={gatewayHealth.detail}
          >
            <span
              aria-hidden="true"
              className={`size-2 shrink-0 rounded-full ${GATEWAY_HEALTH_TONE_CLASS[gatewayHealth.tone]}`}
            />
            {gatewayHealth.label}
          </p>
        </div>
        <div>
          <p className="text-[var(--muted-foreground)] text-xs">Gateway Port</p>
          <p className="font-semibold text-sm">
            {formatRuntimeStatusValue(gatewayPort)}
          </p>
        </div>
        <div>
          <p className="text-[var(--muted-foreground)] text-xs">
            Cloud Connection
          </p>
          <p
            className={`font-semibold text-sm ${CLOUD_CONNECTION_TONE_CLASS[cloudConnection.tone]}`}
            title={cloudConnection.detail}
          >
            {cloudConnection.label}
          </p>
          {cloudConnection.reason ? (
            <p className="mt-1 text-[var(--destructive)] text-xs">
              {cloudConnection.reason}
            </p>
          ) : null}
        </div>
        <div>
          <p className="text-[var(--muted-foreground)] text-xs">Security</p>
          <p className="font-semibold text-sm">
            {formatConnectionSecurityValue(security)}
          </p>
        </div>
        <div>
          <p className="text-[var(--muted-foreground)] text-xs">History Sync</p>
          <p
            className={`font-semibold text-sm ${CLOUD_SYNC_TONE_CLASS[cloudSyncStatus.tone]}`}
            title={cloudSyncStatus.detail}
          >
            {cloudSyncStatus.label}
          </p>
        </div>
      </div>
    </Section>
  );
}

type CloudConnectionDescription = {
  detail: string;
  label: string;
  reason?: string;
  tone: CloudConnectionTone;
};

function describeCloudConnectionStatus(
  connectionEnabled: boolean | null,
  cloudStatus: CloudStatus | null
): CloudConnectionDescription {
  if (connectionEnabled === false) {
    return {
      detail: "Cloud relay connections are disabled in Desktop settings.",
      label: "Disabled",
      tone: CloudConnectionTone.Muted,
    };
  }
  if (cloudStatus?.kind === CloudStatusKind.Online) {
    return {
      detail: "The desktop cloud socket is connected.",
      label: "Connected",
      tone: CloudConnectionTone.Success,
    };
  }
  if (cloudStatus?.kind === CloudStatusKind.Disabled) {
    return {
      detail: cloudStatus.reason,
      label: "Disabled",
      tone: CloudConnectionTone.Muted,
    };
  }
  if (cloudStatus?.kind === CloudStatusKind.Degraded) {
    return {
      detail: cloudStatus.error,
      label: "Connection failed",
      reason: cloudStatus.error,
      tone: CloudConnectionTone.Danger,
    };
  }
  if (cloudStatus?.kind === CloudStatusKind.Unknown) {
    return {
      detail: "The desktop reported an unrecognized cloud socket status.",
      label: "Unknown",
      tone: CloudConnectionTone.Muted,
    };
  }
  if (cloudStatus === null) {
    return {
      detail: "Live cloud socket status is unavailable.",
      label: "Status unavailable",
      tone: CloudConnectionTone.Muted,
    };
  }
  return {
    detail:
      connectionEnabled === true
        ? "The cloud connection is enabled, but the socket is idle."
        : "The cloud socket is idle.",
    label: "Idle",
    tone: CloudConnectionTone.Muted,
  };
}

const UNKNOWN_STATUS_VALUE = "...";

const gatewayPortSchema = z.number().int().min(1).max(65_535);

function formatRuntimeStatusValue(value: unknown): string {
  const parsed = gatewayPortSchema.safeParse(value);
  return parsed.success ? parsed.data.toString() : UNKNOWN_STATUS_VALUE;
}

const connectionSecuritySchema = z
  .object({
    detail: z.string().optional().catch(undefined),
    mode: z
      .union([
        z.literal(ConnectionSecurityMode.Enhanced),
        z.literal(ConnectionSecurityMode.SigningUnavailable),
        z.literal(ConnectionSecurityMode.Standard),
        z.literal(ConnectionSecurityMode.Unconfigured),
      ])
      .optional()
      .catch(undefined),
  })
  .passthrough();

function formatConnectionSecurityValue(value: unknown): string {
  const parsed = connectionSecuritySchema.safeParse(value);
  if (!parsed.success) {
    return UNKNOWN_STATUS_VALUE;
  }
  if (parsed.data.detail && parsed.data.detail.trim().length > 0) {
    return parsed.data.detail;
  }
  if (parsed.data.mode) {
    return parsed.data.mode.replaceAll("_", " ");
  }
  return formatRuntimeStatusValue(undefined);
}

const GatewayHealthTone = {
  Danger: "danger",
  Success: "success",
  Warning: "warning",
} as const;

type GatewayHealthTone =
  (typeof GatewayHealthTone)[keyof typeof GatewayHealthTone];

const GATEWAY_HEALTH_TONE_CLASS: Record<GatewayHealthTone, string> = {
  danger: "bg-[var(--destructive)]",
  success: "bg-[var(--success)]",
  warning: "bg-[var(--warning)]",
};

const OFFLINE_GATEWAY_HEALTH = {
  detail: "The local gateway server is not reachable.",
  label: "Offline",
  tone: GatewayHealthTone.Danger,
} as const;

function describeGatewayHealth(
  gatewayHealthy: unknown,
  serverAlive: unknown
): { detail: string; label: string; tone: GatewayHealthTone } {
  if (serverAlive === false) {
    return OFFLINE_GATEWAY_HEALTH;
  }
  if (gatewayHealthy === true) {
    return {
      detail: "The local gateway is reachable and healthy.",
      label: "Connected",
      tone: GatewayHealthTone.Success,
    };
  }
  if (gatewayHealthy === false) {
    return {
      detail: "The local gateway is reachable but not reporting healthy.",
      label: "Needs Attention",
      tone: GatewayHealthTone.Warning,
    };
  }
  return OFFLINE_GATEWAY_HEALTH;
}
