import type {
  ComputeTarget,
  ComputeTargetServerCapabilities,
} from "@repo/api/src/types/compute-target";
import { publicComputeTargetCapabilities } from "@/app/compute-targets/service/machine-identity";
import { formatUserFullName } from "@/lib/user-display-name";

export type ComputeTargetRecord = {
  id: string;
  organizationId: string;
  userId: string;
  machineName: string;
  platform: string;
  capabilities: unknown;
  supportedOperations: unknown;
  lastSeenAt: Date;
  isOnline: boolean;
  gatewayId?: string | null;
  createdAt: Date;
  updatedAt: Date;
  user?: {
    firstName: string | null;
    lastName: string | null;
  } | null;
};

function formatOwnerName(
  user: { firstName: string | null; lastName: string | null } | null | undefined
): string {
  return (user && formatUserFullName(user)) || "Teammate";
}

export function toComputeTarget(
  target: ComputeTargetRecord | null,
  viewerUserId?: string,
  serverCapabilities?: ComputeTargetServerCapabilities
): ComputeTarget | null {
  if (!target) {
    return null;
  }

  const isOwnedByViewer = viewerUserId ? target.userId === viewerUserId : true;

  return {
    id: target.id,
    organizationId: target.organizationId,
    userId: target.userId,
    machineName: target.machineName,
    platform: target.platform,
    gatewayId: target.gatewayId ?? undefined,
    capabilities: publicComputeTargetCapabilities(target.capabilities),
    supportedOperations: toStringArray(target.supportedOperations),
    lastSeenAt: target.lastSeenAt,
    isOnline: target.isOnline,
    isSharedWithOrg: false,
    serverCapabilities,
    ownerName: isOwnedByViewer ? undefined : formatOwnerName(target.user),
    createdAt: target.createdAt,
    updatedAt: target.updatedAt,
  };
}

export function toRequiredComputeTarget(
  target: ComputeTargetRecord
): ComputeTarget {
  const mapped = toComputeTarget(target);
  if (!mapped) {
    throw new Error("Expected persisted compute target");
  }
  return mapped;
}

export function toComputeTargetList(
  targets: ComputeTargetRecord[],
  viewerUserId?: string
): ComputeTarget[] {
  return targets.flatMap((target) => {
    const mapped = toComputeTarget(target, viewerUserId, {
      agentSessionSync: true,
    });
    return mapped ? [mapped] : [];
  });
}

export const COMPUTE_TARGET_RECORD_SELECT = {
  id: true,
  organizationId: true,
  userId: true,
  machineName: true,
  platform: true,
  capabilities: true,
  supportedOperations: true,
  lastSeenAt: true,
  isOnline: true,
  gatewayId: true,
  createdAt: true,
  updatedAt: true,
} satisfies Record<keyof Omit<ComputeTargetRecord, "user">, true>;

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((entry): entry is string => typeof entry === "string");
}
