import type {
  ComputeTarget as SharedComputeTarget,
  ComputeTargetServerCapabilities as SharedComputeTargetServerCapabilities,
} from "@closedloop-ai/loops-api/compute-target";
import type { JsonObject } from "./common";

export type ComputeTargetServerCapabilities =
  SharedComputeTargetServerCapabilities;

export type ComputeTarget = SharedComputeTarget;

export type RegisterComputeTargetInput = {
  machineName: string;
  platform: string;
  capabilities?: JsonObject;
  supportedOperations: string[];
  allowedDirectories?: string[];
  pluginVersion?: string;
  /** Optional account-scoped observation accepted from the gateway's credential. */
  machineIdentityDigest?: string;
  /**
   * ISS-12032: `null` is a client with no upgrade-capable gateway, and clears
   * an unprotected stored binding; omitted leaves the stored one alone.
   */
  gatewayId?: string | null;
};

export type RegisterComputeTargetResponse = {
  id: string;
  machineName: string;
  isOnline: boolean;

  serverCapabilities?: ComputeTargetServerCapabilities;
};

export const DesktopHelloNackReason = {
  ComputeTargetRegisterFailed: "compute_target_register_failed",
  ComputeTargetUpdateFailed: "compute_target_update_failed",
  OnlineStateUpdateFailed: "online_state_update_failed",
  PendingCommandsLookupFailed: "pending_commands_lookup_failed",
  InternalError: "internal_error",
} as const;
export type DesktopHelloNackReason =
  (typeof DesktopHelloNackReason)[keyof typeof DesktopHelloNackReason];

export const HarnessType = {
  Claude: "claude",
  Codex: "codex",
} as const;
export type HarnessType = (typeof HarnessType)[keyof typeof HarnessType];

export function isComputeTargetOwnedByViewer(
  target: Pick<ComputeTarget, "ownerName">
): boolean {
  return !target.ownerName;
}

export const DESKTOP_HELLO_ACK_SOCKET_EVENT = "desktop.hello.ack" as const;

export type DesktopHelloAckMintingOrigin = {
  mintingApiOrigin?: string;
};

export function toMintingApiOrigin(
  value: string | undefined
): string | undefined {
  if (!value) {
    return undefined;
  }
  try {
    return new URL(value).origin;
  } catch {
    return undefined;
  }
}
