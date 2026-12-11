import { randomUUID } from "node:crypto";
import type { JsonObject } from "@repo/api/src/types/common";
import type { RegisterComputeTargetInput } from "@repo/api/src/types/compute-target";
import type { TransactionClient } from "@repo/database";
import {
  MACHINE_IDENTITY_KEY,
  publicComputeTargetCapabilities,
  readMachineIdentity,
} from "./machine-identity";

export function buildCapabilitiesPayload(
  payload: RegisterComputeTargetInput
): JsonObject {
  const capabilities = publicComputeTargetCapabilities(payload.capabilities);
  delete capabilities[RETIRED_DESKTOP_SECURITY_UPGRADE_CAPABILITY_KEY];

  if (payload.allowedDirectories) {
    capabilities.allowedDirectories = payload.allowedDirectories;
  }
  if (payload.pluginVersion) {
    capabilities.pluginVersion = payload.pluginVersion;
  }

  return capabilities;
}

export function gatewayIdUpdate(gatewayId: string | null | undefined): {
  gatewayId?: string | null;
} {
  if (gatewayId === null) {
    return { gatewayId: null };
  }
  return gatewayId ? { gatewayId } : {};
}

/**
 * ISS-14363: the FEA-2923 sentinel shares `@@unique([userId, machineName])`
 * with its owner's devices, so a Desktop reporting the sentinel's machine name
 * (or a gateway id a sentinel was bound to before this fix) would register onto
 * it. No device listing shows the sentinel and nothing looks one up by name,
 * so it moves to a fresh reserved name and gives up the gateway id, and the
 * Desktop keeps the name it reported on a target of its own. The suffix is
 * random rather than the sentinel's id so no reported name can equal it.
 */
export async function releaseCloudSentinelBinding(
  db: TransactionClient,
  userId: string,
  held: { machineName?: string; gatewayId?: string | null }
): Promise<void> {
  const matches = [
    ...(held.machineName ? [{ machineName: held.machineName }] : []),
    ...(held.gatewayId ? [{ gatewayId: held.gatewayId }] : []),
  ];
  if (matches.length === 0) {
    return;
  }
  const sentinels = await db.computeTarget.findMany({
    where: { userId, isCloudSentinel: true, OR: matches },
    select: { id: true },
  });
  for (const sentinel of sentinels) {
    await db.computeTarget.update({
      where: { id: sentinel.id },
      data: {
        machineName: `${CLOUD_SENTINEL_MACHINE_NAME_PREFIX}${randomUUID()}`,
        gatewayId: null,
      },
      select: { id: true },
    });
  }
}

/** The FEA-2923 migration names every sentinel `__cloud_sentinel__`. */
const CLOUD_SENTINEL_MACHINE_NAME_PREFIX = "__cloud_sentinel__:";

const RETIRED_DESKTOP_SECURITY_UPGRADE_CAPABILITY_KEY =
  "desktopSecurityUpgradeProtocolVersion";

/** A current binding or validated split record can retire a legacy socket. */
export async function hasReassignedGateway(
  db: Pick<TransactionClient, "computeTarget">,
  scope: { organizationId: string; userId: string },
  gatewayId: string
): Promise<boolean> {
  const candidates = await db.computeTarget.findMany({
    where: {
      ...scope,
      isCloudSentinel: false,
      OR: [
        { gatewayId },
        {
          capabilities: {
            path: [MACHINE_IDENTITY_KEY, "retiredGatewayIds"],
            array_contains: [gatewayId],
          },
        },
        {
          capabilities: {
            path: [MACHINE_IDENTITY_KEY, "sharedBinding", "gatewayId"],
            equals: gatewayId,
          },
        },
      ],
    },
    select: { id: true, gatewayId: true, capabilities: true },
  });

  // A live binding supersedes its history, including after a device renames.
  const current = candidates.find(
    (candidate) => candidate.gatewayId === gatewayId
  );
  if (current) {
    return false;
  }
  return candidates.some(({ capabilities }) => {
    const identity = readMachineIdentity(capabilities);
    return (
      identity?.sharedBinding?.gatewayId === gatewayId ||
      identity?.retiredGatewayIds?.includes(gatewayId) === true
    );
  });
}
